// Manager on duty.
//
// Three SharePoint lists, found by name (or by MS_DUTY_*_LIST_ID):
//   DutyManagers  - the managers: Title (name), Email, Mobile, Active, Workspace, Order
//   DutyChanges   - exceptions only: Manager (lookup), Start, End, Title (a note)
//   DutyAlertLog  - written by missedClockInService (one row per alert sent)
//
// Normal weeks are never typed in. The rotation is worked out from Order and
// DUTY_ROTATION_START (e.g. 2026-11-27T16:00 = a Friday 16:00 handover). The
// turn passes DOWN the Order numbers (3 -> 2 -> 1 -> 3 ...): that is the south
// managers' real order with their list as it is (Hnikarr 3, Jan 2,
// Sigtryggur 1), decided 2026-11-30. Each turn is one
// week. A row in DutyChanges always wins over the rotation; if two changes
// overlap, the shorter one wins (the more specific one).
//
// Iceland is UTC all year, so every time here is plain UTC.

import { getGraphAppToken } from './graphAuth';
import { graphDelete, graphGet, graphPost } from './graphClient';
import { getGraphConfig } from './msListsConfig';
import { cacheGetOrSet, cacheInvalidatePrefix } from './simpleCache';
import { optionalEnv } from '../utils/env';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const LISTS_TTL_MS = 60_000;

export type DutyListKey = 'managers' | 'changes' | 'log';

const LIST_NAMES: Record<DutyListKey, { env: string; name: string }> = {
  managers: { env: 'MS_DUTY_MANAGERS_LIST_ID', name: 'DutyManagers' },
  changes: { env: 'MS_DUTY_CHANGES_LIST_ID', name: 'DutyChanges' },
  log: { env: 'MS_DUTY_ALERT_LOG_LIST_ID', name: 'DutyAlertLog' },
};

export type DutyManager = {
  id: string; // SharePoint item id (what the Manager lookup points at)
  name: string;
  email: string;
  mobile: string;
  active: boolean;
  workspace: string;
  order: number | null;
};

export type DutyChange = {
  id: string;
  managerId: string;
  note: string;
  start: number; // ms
  end: number; // ms
};

export type OnDuty = {
  manager: DutyManager;
  source: 'change' | 'rotation' | 'last-on-duty';
  from: number | null;
  to: number | null;
};

// ---------------------------------------------------------------------------
// Small helpers

function asString(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const s = asString(value);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function asBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  const s = asString(value).toLowerCase();
  if (!s) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(s);
}

function asTime(value: unknown): number | null {
  const s = asString(value);
  if (!s) return null;
  // SharePoint returns UTC with a Z. A bare "2026-11-27T16:00" is read as UTC too.
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function dutyWorkspace(): string {
  return optionalEnv('DUTY_WORKSPACE', 'south').trim().toLowerCase();
}

export function rotationStartMs(): number | null {
  return asTime(optionalEnv('DUTY_ROTATION_START', ''));
}

// ---------------------------------------------------------------------------
// Pure logic (no SharePoint), so it can be checked with made-up data.

export function rotationManagers(managers: DutyManager[], workspace = dutyWorkspace()): DutyManager[] {
  return managers
    .filter((m) => m.active && m.order != null && (!m.workspace || m.workspace.toLowerCase() === workspace))
    .sort((a, b) => (a.order! - b.order!) || a.name.localeCompare(b.name));
}

// Who is on duty in the week starting at DUTY_ROTATION_START: a name or email
// from DutyManagers (DUTY_ROTATION_FIRST). Empty = the manager with the highest Order.
export function rotationFirst(): string {
  return optionalEnv('DUTY_ROTATION_FIRST', '').trim().toLowerCase();
}

function rotationAt(at: number, managers: DutyManager[], startMs: number | null, first = rotationFirst()): OnDuty | null {
  // The turn passes down the Order numbers: 3, then 2, then 1, then 3 again.
  const turn = rotationManagers(managers).slice().reverse();
  if (!turn.length || startMs == null) return null;
  const offset = Math.max(0, first ? turn.findIndex((m) => m.name.toLowerCase() === first || m.email === first) : 0);
  const week = Math.floor((at - startMs) / WEEK_MS);
  const idx = (((week + offset) % turn.length) + turn.length) % turn.length;
  const from = startMs + week * WEEK_MS;
  return { manager: turn[idx], source: 'rotation', from, to: from + WEEK_MS };
}

export function whoIsOnDuty(
  at: number,
  managers: DutyManager[],
  changes: DutyChange[],
  startMs: number | null
): OnDuty | null {
  const byId = new Map(managers.map((m) => [m.id, m]));

  const covering = changes
    .filter((c) => c.start <= at && at < c.end && byId.has(c.managerId))
    .sort((a, b) => (a.end - a.start) - (b.end - b.start) || Number(b.id) - Number(a.id));
  if (covering.length) {
    const c = covering[0];
    return { manager: byId.get(c.managerId)!, source: 'change', from: c.start, to: c.end };
  }

  const rot = rotationAt(at, managers, startMs);
  if (rot) return rot;

  // A gap (no rotation set up and no change covers now): the manager whose
  // duty ended most recently stays responsible.
  const last = changes
    .filter((c) => c.end <= at && byId.has(c.managerId))
    .sort((a, b) => b.end - a.end)[0];
  if (last) return { manager: byId.get(last.managerId)!, source: 'last-on-duty', from: last.start, to: last.end };
  return null;
}

// When does `managerId` next start a duty after `now`? Checks every moment
// the answer can change: rotation handovers and the start/end of changes.
export function nextDutyStart(
  managerId: string,
  now: number,
  managers: DutyManager[],
  changes: DutyChange[],
  startMs: number | null,
  horizonMs = 10 * WEEK_MS
): number | null {
  const points = new Set<number>();
  if (startMs != null) {
    const firstWeek = Math.floor((now - startMs) / WEEK_MS) + 1;
    for (let w = firstWeek; startMs + w * WEEK_MS <= now + horizonMs; w += 1) points.add(startMs + w * WEEK_MS);
  }
  for (const c of changes) {
    for (const p of [c.start, c.end]) if (p > now && p <= now + horizonMs) points.add(p);
  }
  for (const p of Array.from(points).sort((a, b) => a - b)) {
    const at = whoIsOnDuty(p, managers, changes, startMs);
    const before = whoIsOnDuty(p - 60_000, managers, changes, startMs);
    if (at?.manager.id === managerId && before?.manager.id !== managerId) return p;
  }
  return null;
}

export type DutySegment = { from: number; to: number; managerId: string | null; source: OnDuty['source'] | null };
export type DutyWeek = { from: number; to: number; rotationManagerId: string | null; segments: DutySegment[] };

// The duty weeks from the current one on, with who is on duty in each part of
// the week once changes are applied. A week with no change has one segment.
export function dutySchedule(
  now: number,
  weeks: number,
  managers: DutyManager[],
  changes: DutyChange[],
  startMs: number | null
): DutyWeek[] {
  if (startMs == null) return [];
  const out: DutyWeek[] = [];
  const firstFrom = startMs + Math.floor((now - startMs) / WEEK_MS) * WEEK_MS;
  for (let i = 0; i < weeks; i += 1) {
    const from = firstFrom + i * WEEK_MS;
    const to = from + WEEK_MS;
    const points = new Set<number>([from]);
    for (const c of changes) for (const p of [c.start, c.end]) if (p > from && p < to) points.add(p);
    const sorted = Array.from(points).sort((a, b) => a - b);
    const segments: DutySegment[] = [];
    sorted.forEach((p, idx) => {
      const who = whoIsOnDuty(p, managers, changes, startMs);
      const seg = { from: p, to: sorted[idx + 1] ?? to, managerId: who?.manager.id ?? null, source: who?.source ?? null };
      const prev = segments[segments.length - 1];
      if (prev && prev.managerId === seg.managerId && prev.source === seg.source) prev.to = seg.to;
      else segments.push(seg);
    });
    out.push({ from, to, rotationManagerId: rotationAt(from, managers, startMs)?.manager.id ?? null, segments });
  }
  return out;
}

// "8123456" / "812 3456" -> "+3548123456". Numbers with a country code are kept.
export function toInternationalPhone(raw: unknown): string {
  const s = asString(raw).replace(/[\s\-().]/g, '');
  if (!s) return '';
  if (s.startsWith('+')) return s;
  if (s.startsWith('00')) return `+${s.slice(2)}`;
  if (/^\d{7}$/.test(s)) return `+354${s}`;
  if (/^354\d{7}$/.test(s)) return `+${s}`;
  return s;
}

// ---------------------------------------------------------------------------
// SharePoint

type GraphItem = { id: string; fields?: Record<string, unknown> };
type GraphItems = { value: GraphItem[]; '@odata.nextLink'?: string };

async function siteUrl(): Promise<{ base: string; token: string }> {
  const graph = getGraphConfig();
  const token = await getGraphAppToken(graph);
  return { base: `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(graph.siteId)}`, token };
}

const listIdCache = new Map<DutyListKey, string>();

export async function dutyListId(key: DutyListKey): Promise<string | null> {
  const explicit = optionalEnv(LIST_NAMES[key].env, '').trim();
  if (explicit) return explicit;
  const cached = listIdCache.get(key);
  if (cached) return cached;

  const { base, token } = await siteUrl();
  const res = await graphGet<{ value: Array<{ id: string; displayName?: string; name?: string }> }>(
    `${base}/lists?$select=id,displayName,name&$top=999`,
    token
  );
  const want = LIST_NAMES[key].name.toLowerCase();
  const found = (res.value || []).find(
    (l) => asString(l.displayName).toLowerCase() === want || asString(l.name).toLowerCase() === want
  );
  if (!found?.id) return null;
  listIdCache.set(key, found.id);
  return found.id;
}

export function dutyListName(key: DutyListKey): string {
  return LIST_NAMES[key].name;
}

async function readAllItems(listId: string): Promise<GraphItem[]> {
  const { base, token } = await siteUrl();
  const items: GraphItem[] = [];
  let next: string | undefined = `${base}/lists/${encodeURIComponent(listId)}/items?$expand=fields&$top=999`;
  while (next) {
    const page: GraphItems = await graphGet<GraphItems>(next, token);
    items.push(...(page.value || []));
    next = page['@odata.nextLink'];
  }
  return items;
}

async function requireListId(key: DutyListKey): Promise<string> {
  const id = await dutyListId(key);
  if (!id) throw new Error(`SharePoint list "${dutyListName(key)}" was not found.`);
  return id;
}

// SharePoint gives each column a hidden code name, fixed when the column is
// first created, and it is not always what was typed: "Order" is reserved by
// SharePoint, so a column typed "Order" becomes "Order0". Find each column by
// its code name first, else by the name people see.
type GraphColumnLite = { name: string; displayName?: string; hidden?: boolean; readOnly?: boolean };

export function pickColumnNames(cols: GraphColumnLite[], wanted: string[]): Record<string, string | null> {
  const visible = cols.filter((c) => !c.hidden);
  const out: Record<string, string | null> = {};
  for (const want of wanted) {
    const byCode = visible.find((c) => c.name === want);
    const byLabel = visible.find((c) => !c.readOnly && asString(c.displayName).toLowerCase() === want.toLowerCase());
    out[want] = byCode?.name || byLabel?.name || null;
  }
  return out;
}

const columnNameCache = new Map<DutyListKey, { at: number; names: Record<string, string | null> }>();

async function columnNames(key: DutyListKey): Promise<Record<string, string>> {
  const cached = columnNameCache.get(key);
  let names = cached && Date.now() - cached.at < 10 * 60_000 ? cached.names : null;
  if (!names) {
    const { base, token } = await siteUrl();
    const cols = await graphGet<{ value: GraphColumnLite[] }>(
      `${base}/lists/${encodeURIComponent(await requireListId(key))}/columns`,
      token
    );
    names = pickColumnNames(cols.value || [], EXPECTED[key].map((e) => e.name));
    columnNameCache.set(key, { at: Date.now(), names });
  }
  // A missing column reads as empty; the setup check reports it.
  const out: Record<string, string> = {};
  for (const [want, code] of Object.entries(names)) out[want] = code || want;
  return out;
}

export async function loadManagers(opts: { fresh?: boolean } = {}): Promise<DutyManager[]> {
  if (opts.fresh) cacheInvalidatePrefix('duty|managers');
  return cacheGetOrSet<DutyManager[]>({
    key: 'duty|managers',
    ttlMs: LISTS_TTL_MS,
    staleWhileRevalidate: false,
    factory: async () => {
      const items = await readAllItems(await requireListId('managers'));
      const col = await columnNames('managers');
      return items.map((it) => {
        const f = it.fields || {};
        return {
          id: asString(it.id),
          name: asString(f.Title),
          email: asString(f[col.Email]).toLowerCase(),
          mobile: asString(f[col.Mobile]),
          active: asBool(f[col.Active], true),
          workspace: asString(f[col.Workspace]).toLowerCase(),
          order: asNumber(f[col.Order]),
        };
      });
    },
  });
}

export async function loadChanges(opts: { fresh?: boolean } = {}): Promise<DutyChange[]> {
  if (opts.fresh) cacheInvalidatePrefix('duty|changes');
  return cacheGetOrSet<DutyChange[]>({
    key: 'duty|changes',
    ttlMs: LISTS_TTL_MS,
    staleWhileRevalidate: false,
    factory: async () => {
      const items = await readAllItems(await requireListId('changes'));
      const col = await columnNames('changes');
      const out: DutyChange[] = [];
      for (const it of items) {
        const f = it.fields || {};
        const start = asTime(f[col.Start]);
        const end = asTime(f[col.End]);
        const managerId = asString(f[`${col.Manager}LookupId`]);
        if (start == null || end == null || end <= start || !managerId) continue;
        out.push({ id: asString(it.id), managerId, note: asString(f.Title), start, end });
      }
      return out;
    },
  });
}

export async function getOnDuty(at = Date.now()): Promise<OnDuty | null> {
  const [managers, changes] = await Promise.all([loadManagers(), loadChanges()]);
  return whoIsOnDuty(at, managers, changes, rotationStartMs());
}

// Add or remove a row in DutyChanges (the managers' own changes to the rotation).
export async function createChange(input: { managerId: string; start: number; end: number; note: string }): Promise<string> {
  const { base, token } = await siteUrl();
  const listId = await requireListId('changes');
  const col = await columnNames('changes');
  const created = await graphPost<{ id?: string }>(`${base}/lists/${encodeURIComponent(listId)}/items`, token, {
    fields: {
      Title: input.note.slice(0, 255),
      [`${col.Manager}LookupId`]: String(input.managerId),
      [col.Start]: new Date(input.start).toISOString(),
      [col.End]: new Date(input.end).toISOString(),
    },
  });
  cacheInvalidatePrefix('duty|changes');
  return asString(created?.id);
}

export async function deleteChange(id: string): Promise<void> {
  const { base, token } = await siteUrl();
  const listId = await requireListId('changes');
  await graphDelete(`${base}/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(id)}`, token);
  cacheInvalidatePrefix('duty|changes');
}

// ---------------------------------------------------------------------------
// Alert log

export type AlertLogRow = {
  key: string;
  shiftDate: string; // YYYY-MM-DD
  shift: string;
  startTime: string;
  driver: string;
  sentTo: string;
  status: 'sent' | 'test' | 'failed';
  message: string;
  sentAt: number;
};

export async function loadAlertLogKeys(): Promise<Set<string>> {
  const items = await readAllItems(await requireListId('log'));
  return new Set(items.map((it) => asString(it.fields?.Title)).filter(Boolean));
}

export async function writeAlertLog(row: AlertLogRow): Promise<void> {
  const { base, token } = await siteUrl();
  const listId = await requireListId('log');
  const col = await columnNames('log');
  await graphPost(`${base}/lists/${encodeURIComponent(listId)}/items`, token, {
    fields: {
      Title: row.key,
      [col.ShiftDate]: `${row.shiftDate}T00:00:00Z`,
      [col.Shift]: row.shift.slice(0, 255),
      [col.StartTime]: row.startTime.slice(0, 255),
      [col.Driver]: row.driver.slice(0, 255),
      [col.SentTo]: row.sentTo.slice(0, 255),
      [col.Status]: row.status,
      // Single line of text holds 255 characters at most.
      [col.Message]: row.message.slice(0, 255),
      [col.SentAt]: new Date(row.sentAt).toISOString(),
    },
  });
}

// ---------------------------------------------------------------------------
// Setup check: are the lists and columns there, and of the right kind?

type GraphColumn = {
  name: string;
  displayName?: string;
  hidden?: boolean;
  readOnly?: boolean;
  text?: unknown;
  number?: unknown;
  boolean?: unknown;
  lookup?: { listId?: string; columnName?: string };
  dateTime?: { format?: string };
};

const EXPECTED: Record<DutyListKey, Array<{ name: string; kind: 'text' | 'number' | 'boolean' | 'lookup' | 'dateTime'; needsTime?: boolean; why: string }>> = {
  managers: [
    { name: 'Email', kind: 'text', why: 'recognises the manager when they sign in, and is where the alert email goes' },
    { name: 'Mobile', kind: 'text', why: 'the number for the later SMS' },
    { name: 'Active', kind: 'boolean', why: 'switch off someone who leaves' },
    { name: 'Workspace', kind: 'text', why: 'which area the manager covers' },
    { name: 'Order', kind: 'number', why: 'their place in the weekly rotation (1, 2, 3)' },
  ],
  changes: [
    { name: 'Manager', kind: 'lookup', why: 'who covers the change' },
    { name: 'Start', kind: 'dateTime', needsTime: true, why: 'when the change begins' },
    { name: 'End', kind: 'dateTime', needsTime: true, why: 'when the change ends' },
  ],
  log: [
    { name: 'ShiftDate', kind: 'dateTime', why: 'the day of the shift' },
    { name: 'Shift', kind: 'text', why: 'the shift name' },
    { name: 'StartTime', kind: 'text', why: 'the shift start' },
    { name: 'Driver', kind: 'text', why: 'the driver' },
    { name: 'SentTo', kind: 'text', why: 'who got the alert' },
    { name: 'Status', kind: 'text', why: 'sent / test / failed' },
    { name: 'Message', kind: 'text', why: 'the alert text' },
    { name: 'SentAt', kind: 'dateTime', needsTime: true, why: 'when it was sent' },
  ],
};

export type DutyCheckProblem = { list: string; message: string };

export async function checkDutyLists(): Promise<{ problems: DutyCheckProblem[]; lists: Record<string, string | null> }> {
  const problems: DutyCheckProblem[] = [];
  const lists: Record<string, string | null> = {};
  const { base, token } = await siteUrl();

  for (const key of Object.keys(EXPECTED) as DutyListKey[]) {
    const listName = dutyListName(key);
    const id = await dutyListId(key);
    lists[listName] = id;
    if (!id) {
      problems.push({ list: listName, message: `List "${listName}" not found on the site.` });
      continue;
    }
    const cols = await graphGet<{ value: GraphColumn[] }>(`${base}/lists/${encodeURIComponent(id)}/columns`, token);
    const byName = new Map((cols.value || []).map((c) => [c.name, c]));
    const codeNames = pickColumnNames(cols.value || [], EXPECTED[key].map((e) => e.name));
    for (const exp of EXPECTED[key]) {
      const code = codeNames[exp.name];
      const col = code ? byName.get(code) : undefined;
      if (!col) {
        problems.push({ list: listName, message: `Column "${exp.name}" is missing (${exp.why}).` });
        continue;
      }
      const kind = (['text', 'number', 'boolean', 'lookup', 'dateTime'] as const).find((k) => col[k] != null);
      if (kind !== exp.kind) {
        problems.push({ list: listName, message: `Column "${exp.name}" should be ${kindLabel(exp.kind)}, but it is ${kindLabel(kind)}.` });
        continue;
      }
      if (exp.kind === 'dateTime' && exp.needsTime && col.dateTime?.format === 'dateOnly') {
        problems.push({ list: listName, message: `Column "${exp.name}" is date only. Turn on "Include time" in the column settings.` });
      }
      if (exp.kind === 'lookup') {
        const managersId = await dutyListId('managers');
        if (managersId && col.lookup?.listId && col.lookup.listId.toLowerCase() !== managersId.toLowerCase()) {
          problems.push({ list: listName, message: `Column "${exp.name}" should look up the DutyManagers list.` });
        }
      }
    }
  }
  return { problems, lists };
}

function kindLabel(kind: string | undefined): string {
  switch (kind) {
    case 'text': return 'Single line of text';
    case 'number': return 'Number';
    case 'boolean': return 'Yes/No';
    case 'lookup': return 'Lookup';
    case 'dateTime': return 'Date and Time';
    default: return 'another type';
  }
}
