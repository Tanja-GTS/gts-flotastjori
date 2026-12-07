import { optionalEnv } from '../utils/env';
import { HttpError } from '../utils/httpError';

export type ExternalShiftPlan = {
  id: number;
  name: string;
  ssn?: string | null;
  ssn_name?: string;
  default_group?: number;
  arr: string;
  dep?: string | null;
  arrdeptype?: string;
  dirty?: boolean;
  shifttype?: number | null;
  color?: string | null;
  descr?: string | null;
  location?: number | null;
  arrdep?: number | null;
  shiftplangroup?: number | null;
  shiftplangroup_pos?: number | null;
  predefinedshift?: number | null;
  unassigned?: boolean;
};

// One row from /arrdeps/. Tímon returns both planned rows (arrdeptype "VK",
// round times) and real clock-in punches (arrdeptype "TI", precise timestamps,
// dep=null while the person is still clocked in).
export type ExternalArrdep = {
  id: number;
  ssn?: string | null;
  arr: string;
  dep?: string | null;
  arrdeptype?: string | null;
  howregistered?: string | null;
  closed?: boolean;
  approved?: boolean;
};

// One person from /presence/. Only the contact fields we copy into the Drivers
// list are typed here; the row carries live clock status too.
export type ExternalPerson = {
  ssn?: string | null;
  name?: string | null;
  email?: string | null;
  mobilephone?: string | null;
  workphone?: string | null;
  grpno?: string | null;
};

export function getTimonConfig() {
  return {
    baseUrl: optionalEnv('TIMON_API_BASE_URL', 'https://gts.timon.is/api/v2').trim().replace(/\/$/, ''),
    token: optionalEnv('TIMON_API_TOKEN', '').trim(),
    tokenHeader: optionalEnv('TIMON_API_TOKEN_HEADER', 'Authorization').trim(),
    tokenPrefix: optionalEnv('TIMON_API_TOKEN_PREFIX', 'Token').trim(),
  };
}

// Which Tímon groups each workspace takes its shifts from, e.g. "south=1200"
// (1200 = Strætó). Several: "south=1200,1201;airport=1300". A workspace that
// is not listed gets everyone.
export function timonGroupsForWorkspace(workspaceId: string): string {
  const raw = optionalEnv('TIMON_WORKSPACE_GROUPS', 'south=1200');
  for (const entry of raw.split(';')) {
    const [ws, groups] = entry.split('=').map((part) => (part || '').trim());
    if (ws && groups && ws.toLowerCase() === workspaceId.trim().toLowerCase()) return groups;
  }
  return '';
}

export function timonTokenConfigured(): boolean {
  return Boolean(getTimonConfig().token);
}

function timonAuthHeaders(): Record<string, string> {
  const cfg = getTimonConfig();
  if (!cfg.token) {
    throw new HttpError(400, 'Tímon API token not configured', { code: 'timon_token_missing' });
  }

  const headerValue = cfg.tokenPrefix ? `${cfg.tokenPrefix} ${cfg.token}` : cfg.token;
  return {
    [cfg.tokenHeader]: headerValue,
    Accept: 'application/json',
  };
}

// Tímon limits how often it may be asked and answers 429 "too many requests".
// After a 429, every Tímon call in this server waits (fails at once, without
// asking Tímon) until the pause is over, so open screens polling every minute
// don't keep the block going. Tímon's Retry-After is used when it sends one.
const TIMON_PAUSE_DEFAULT_MS = 5 * 60_000;
let timonPausedUntil = 0;

export function timonPausedUntilMs(): number {
  return timonPausedUntil;
}

async function timonGet(url: string, what: string, code: string): Promise<unknown> {
  const now = Date.now();
  if (now < timonPausedUntil) {
    const mins = Math.ceil((timonPausedUntil - now) / 60_000);
    throw new HttpError(429, `Tímon ${what} request failed: 429 (paused, trying again in ${mins} min)`, { code });
  }
  const res = await fetch(url, { method: 'GET', headers: timonAuthHeaders() });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 429) {
      const retryAfterS = Number(res.headers.get('retry-after'));
      const pauseMs = Number.isFinite(retryAfterS) && retryAfterS > 0 ? retryAfterS * 1000 : TIMON_PAUSE_DEFAULT_MS;
      timonPausedUntil = Date.now() + Math.min(pauseMs, 60 * 60_000);
      // eslint-disable-next-line no-console
      console.warn(
        `[timon] 429 on ${what}; pausing all Tímon calls for ${Math.round(pauseMs / 1000)}s` +
          ` (retry-after=${res.headers.get('retry-after') ?? 'none'}) ${text.slice(0, 300)}`
      );
    }
    throw new HttpError(res.status, `Tímon ${what} request failed: ${res.status}`, { code, details: text });
  }
  return res.json();
}

function buildShiftplanUrl(params: {
  fromdate?: string;
  todate?: string;
  groups?: string;
  ssns?: string;
}) {
  const cfg = getTimonConfig();
  const url = new URL(`${cfg.baseUrl}/shiftplan/`);
  if (params.fromdate) url.searchParams.set('fromdate', params.fromdate);
  if (params.todate) url.searchParams.set('todate', params.todate);
  if (params.groups) url.searchParams.set('groups', params.groups);
  if (params.ssns) url.searchParams.set('ssns', params.ssns);
  return url.toString();
}

export async function fetchTimonShiftPlans(params: {
  fromdate?: string;
  todate?: string;
  groups?: string;
  ssns?: string;
}): Promise<ExternalShiftPlan[]> {
  const data = await timonGet(buildShiftplanUrl(params), 'shiftplan', 'timon_shiftplan_failed');
  return Array.isArray(data) ? (data as ExternalShiftPlan[]) : [];
}

export async function fetchTimonArrdeps(params: {
  fromdate: string;
  todate: string;
  ssn?: string;
}): Promise<ExternalArrdep[]> {
  const cfg = getTimonConfig();
  const url = new URL(`${cfg.baseUrl}/arrdeps/`);
  url.searchParams.set('fromdate', params.fromdate);
  url.searchParams.set('todate', params.todate);
  if (params.ssn) url.searchParams.set('ssn', params.ssn);

  const data = await timonGet(url.toString(), 'arrdeps', 'timon_arrdeps_failed');
  return Array.isArray(data) ? (data as ExternalArrdep[]) : [];
}

// Everyone in Tímon, with contact details. One call returns all employees.
export async function fetchTimonPeople(): Promise<ExternalPerson[]> {
  const cfg = getTimonConfig();
  const data = await timonGet(`${cfg.baseUrl}/presence/`, 'presence', 'timon_presence_failed');
  return Array.isArray(data) ? (data as ExternalPerson[]) : [];
}
