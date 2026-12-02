// Missed clock-in alerts.
//
// Every minute: 10 minutes after a shift starts, if the driver assigned to it
// in Tímon has not clocked in, email the manager on duty. Once per shift.
//
// Everything about the shift comes from Tímon (shift plan + clock-ins + a live
// presence check just before sending), never from our SharePoint copy, so a
// wrongly typed shift time in our lists cannot cause a false alarm.
//
// Settings (Render web service):
//   DUTY_ALERTS_ENABLED=true        run the check at all (default: off)
//   DUTY_ALERTS_TEST_EMAIL=...      test mode: every alert goes here instead
//   DUTY_ALERTS_LIVE=true           leave test mode; alerts go to the manager on duty
//   DUTY_ALERT_AFTER_MINUTES=10     how late before alerting
//   DUTY_ALERT_CATCHUP_MINUTES=30   after a restart, still alert for shifts that
//                                   started up to this long ago (older ones are skipped)

import { optionalEnv } from '../utils/env';
import { resolveDriversBySsn } from './driversService';
import {
  dutyWorkspace,
  getOnDuty,
  loadAlertLogKeys,
  toInternationalPhone,
  writeAlertLog,
} from './dutyService';
import { sendConfirmationEmail } from './mailService';
import { brevoApiKey, sendViaBrevo } from './brevoMail';
import { cacheGetOrSet } from './simpleCache';
import { isHttpError } from '../utils/httpError';
import {
  fetchTimonArrdeps,
  fetchTimonPeople,
  fetchTimonShiftPlans,
  timonGroupsForWorkspace,
  timonTokenConfigured,
  type ExternalArrdep,
  type ExternalShiftPlan,
} from './timonService';

const MIN = 60_000;
// A clock-in more than this long before the shift is an old punch someone
// forgot to close, not a clock-in for this shift.
const STALE_PUNCH_MS = 16 * 60 * MIN;
const MAX_SEND_ATTEMPTS = 3;

function boolEnv(name: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes(optionalEnv(name, '').trim().toLowerCase());
}

function numEnv(name: string, fallback: number): number {
  const n = Number(optionalEnv(name, String(fallback)));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

// Alerts go out through Brevo from the app's own address. Without a Brevo key
// they fall back to the Microsoft mailbox (MAIL_SENDER_UPN).
function alertSender(): string {
  return brevoApiKey()
    ? `${optionalEnv('DUTY_ALERTS_FROM_EMAIL', 'noreply@gts-fleet.app').trim()} (Brevo)`
    : `${optionalEnv('MAIL_SENDER_UPN', '').trim() || 'not set'} (Microsoft)`;
}

async function sendAlertEmail(to: string, subject: string, html: string): Promise<void> {
  const apiKey = brevoApiKey();
  if (apiKey) {
    await sendViaBrevo({
      apiKey,
      fromEmail: optionalEnv('DUTY_ALERTS_FROM_EMAIL', 'noreply@gts-fleet.app').trim(),
      fromName: optionalEnv('DUTY_ALERTS_FROM_NAME', 'GTS Fleet').trim(),
      to,
      subject,
      html,
    });
    return;
  }
  await sendConfirmationEmail({ to, subject, html });
}

export function alertSettings() {
  const testEmail = optionalEnv('DUTY_ALERTS_TEST_EMAIL', '').trim();
  const live = boolEnv('DUTY_ALERTS_LIVE');
  return {
    enabled: boolEnv('DUTY_ALERTS_ENABLED'),
    live,
    testMode: !live,
    testEmailSet: Boolean(testEmail),
    testEmail,
    afterMinutes: numEnv('DUTY_ALERT_AFTER_MINUTES', 10),
    catchupMinutes: numEnv('DUTY_ALERT_CATCHUP_MINUTES', 30),
    workspace: dutyWorkspace(),
    senderSet: Boolean(brevoApiKey() || optionalEnv('MAIL_SENDER_UPN', '').trim()),
    sender: alertSender(),
    timonSet: timonTokenConfigured(),
  };
}

// ---------------------------------------------------------------------------
// Pure logic

function normalizeSsn(raw: unknown): string {
  return String(raw ?? '').replace(/[\s-]/g, '');
}

// Tímon timestamps carry no zone; Iceland is UTC, so read them as UTC.
export function timonMs(raw: unknown): number | null {
  const m = String(raw ?? '').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4] || '00'}Z`);
}

function hhmm(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const SHIFT_WORDS: Record<string, string> = {
  morgun: 'morning',
  morgunn: 'morning',
  'kvöld': 'evening',
  kvold: 'evening',
  dagur: 'day',
  dag: 'day',
  'nótt': 'night',
  nott: 'night',
};

// "52-B Morgun-V" -> "52-B morning". Seasonal -V/-W suffixes are dropped and
// the common shift words are put in English; anything else is kept as it is.
export function shiftLabel(name: unknown): string {
  const clean = String(name ?? '')
    .trim()
    .replace(/[-\s][VW]$/i, '')
    // Tímon names are typed by hand: "53 - Morgun -", "51C - Morgun".
    .replace(/\s+-\s+/g, ' ')
    .replace(/^[-\s]+|[-\s]+$/g, '');
  return clean
    .split(/\s+/)
    .map((w) => SHIFT_WORDS[w.toLowerCase()] ?? w)
    .join(' ');
}

export type Punch = { ssn: string; inMs: number; outMs: number | null };

export function punchesFrom(arrdeps: ExternalArrdep[]): Punch[] {
  const out: Punch[] = [];
  for (const row of arrdeps) {
    if (String(row.arrdeptype || '').toUpperCase() !== 'TI') continue; // real clock-ins only
    const ssn = normalizeSsn(row.ssn);
    const inMs = timonMs(row.arr);
    if (!ssn || inMs == null) continue;
    out.push({ ssn, inMs, outMs: row.dep ? timonMs(row.dep) : null });
  }
  return out;
}

export type ShiftCheck = {
  key: string;
  timonId: number;
  ssn: string;
  driverName: string;
  shiftName: string;
  label: string;
  startMs: number;
  dueMs: number;
  status: 'unassigned' | 'upcoming' | 'clocked-in' | 'missing';
  clockedInAt: number | null;
  // Missing when the alert was due, but clocked in afterwards.
  lateClockInAt?: number | null;
};

// Is the driver at work at `at`? Yes if a clock-in started no later than `at`
// (and not a stale one from long before), and was still open at the shift
// start. That covers: clocked in early, still on from the previous shift, and
// clocked in late but before `at`. Clocking out between shifts and not back in
// leaves no such punch, so it alerts, which is what we want.
export function findClockIn(punches: Punch[], ssn: string, startMs: number, at: number): Punch | null {
  return (
    punches
      .filter(
        (p) =>
          p.ssn === ssn &&
          p.inMs <= at &&
          p.inMs >= startMs - STALE_PUNCH_MS &&
          (p.outMs == null || p.outMs > startMs)
      )
      .sort((a, b) => a.inMs - b.inMs)[0] || null
  );
}

export function checkShifts(params: {
  plans: ExternalShiftPlan[];
  punches: Punch[];
  now: number;
  afterMinutes: number;
  judgeAt?: 'now' | 'due';
}): ShiftCheck[] {
  const seen = new Set<string>();
  const out: ShiftCheck[] = [];
  for (const row of params.plans) {
    const startMs = timonMs(row.arr);
    if (startMs == null) continue;
    const ssn = normalizeSsn(row.ssn);
    const dueMs = startMs + params.afterMinutes * MIN;
    const base = {
      timonId: row.id,
      ssn,
      driverName: String(row.ssn_name || '').trim(),
      shiftName: String(row.name || '').trim(),
      label: shiftLabel(row.name),
      startMs,
      dueMs,
      clockedInAt: null as number | null,
    };

    if (row.unassigned || !ssn) {
      out.push({ ...base, key: `timon-${row.id}-unassigned`, status: 'unassigned' });
      continue;
    }

    // Same driver, same start (double-booked rows): one alert only.
    const dedupe = `${ssn}|${startMs}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    // Key: the Tímon row + the driver. A new driver on the row gets their own
    // alert; a changed start time on the same row does not alert twice.
    const key = `timon-${row.id}-${ssn}`;
    if (params.now < dueMs) {
      out.push({ ...base, key, status: 'upcoming' });
      continue;
    }
    // Live: judge now (a late clock-in before this minute counts). Replay of a
    // whole day: judge at the moment the alert was due.
    const at = params.judgeAt === 'due' ? dueMs : params.now;
    const punch = findClockIn(params.punches, ssn, startMs, at);
    const later = punch ? null : findClockIn(params.punches, ssn, startMs, params.now);
    out.push({
      ...base,
      key,
      status: punch ? 'clocked-in' : 'missing',
      clockedInAt: punch?.inMs ?? null,
      lateClockInAt: later?.inMs ?? null,
    });
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.label.localeCompare(b.label));
}

export function alertText(c: { label: string; startMs: number; driverName: string }, phone: string): string {
  const call = phone ? `Call driver at ${phone}` : 'No phone number on file for the driver.';
  return `${c.label} shift started at ${hhmm(c.startMs)}. The driver ${c.driverName || 'unknown'} has not clocked in yet. ${call}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

export function alertEmail(params: {
  check: ShiftCheck;
  phone: string;
  testNote?: string;
}): { subject: string; html: string; text: string } {
  const { check, phone } = params;
  const text = alertText(check, phone);
  const subject = `Not clocked in: ${check.label} ${hhmm(check.startMs)} – ${check.driverName || 'unknown driver'}`;
  const call = phone
    ? `Call driver at <a href="tel:${escapeHtml(phone)}" style="font-weight:600">${escapeHtml(phone)}</a>`
    : 'No phone number on file for the driver.';
  const html = `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.5;color:#151922">
<p style="margin:0 0 12px">${escapeHtml(`${check.label} shift started at ${hhmm(check.startMs)}.`)}<br>
The driver <strong>${escapeHtml(check.driverName || 'unknown')}</strong> has not clocked in yet.<br>
${call}</p>
<p style="margin:0;color:#6D7076;font-size:13px">Checked in Tímon at ${hhmm(Date.now())}. This email is sent once per shift.</p>
${params.testNote ? `<p style="margin:12px 0 0;padding:8px 10px;background:#FEF3C7;color:#92400E;font-size:13px">${escapeHtml(params.testNote)}</p>` : ''}
</div>`;
  return { subject: params.testNote ? `[TEST] ${subject}` : subject, html, text };
}

// ---------------------------------------------------------------------------
// Tímon

// Tímon limits how often it may be asked (it answers 429 "too many requests").
// The check runs every minute, so it must not ask Tímon every minute:
// - the shift plan is reused for 10 minutes (it rarely changes within a day);
// - clock-ins are only fetched when some shift has reached its alert time,
//   and are shared for a minute with the clock badges on the cards.
const PLANS_TTL_MS = 10 * MIN;
const ARRDEPS_TTL_MS = 60_000;
// After a 429, leave Tímon alone for this long.
const TIMON_BACKOFF_MS = 10 * MIN;

async function loadPlans(now: number): Promise<ExternalShiftPlan[]> {
  const today = isoDate(now);
  const yesterday = isoDate(now - 24 * 60 * MIN);
  const groups = timonGroupsForWorkspace(dutyWorkspace());
  return cacheGetOrSet<ExternalShiftPlan[]>({
    key: `duty-alerts|plans|${yesterday}|${today}|${groups}`,
    ttlMs: PLANS_TTL_MS,
    factory: () => fetchTimonShiftPlans({ fromdate: yesterday, todate: today, groups }),
    staleWhileRevalidate: false,
  });
}

async function loadPunches(now: number): Promise<Punch[]> {
  const today = isoDate(now);
  const yesterday = isoDate(now - 24 * 60 * MIN);
  // Same key as the clock badges (timonClockStatusService) for the same days.
  const arrdeps = await cacheGetOrSet<ExternalArrdep[]>({
    key: `timon-arrdeps|${yesterday}|${today}`,
    ttlMs: ARRDEPS_TTL_MS,
    factory: () => fetchTimonArrdeps({ fromdate: yesterday, todate: today }),
    staleWhileRevalidate: false,
  });
  return punchesFrom(arrdeps);
}

async function loadDay(now: number): Promise<{ plans: ExternalShiftPlan[]; punches: Punch[] }> {
  const [plans, punches] = await Promise.all([loadPlans(now), loadPunches(now)]);
  return { plans, punches };
}

// Last look before sending: does Tímon say this person is at work right now?
async function presentNow(ssn: string, people: Array<Record<string, unknown>>): Promise<boolean> {
  const person = people.find((p) => normalizeSsn(p.ssn) === ssn);
  if (!person) return false;
  if (Number(person.availability) === 1) return true;
  return Boolean(person.curr_arrdep__arr) && !person.curr_arrdep__dep;
}

async function driverPhones(ssns: string[], people: Array<Record<string, unknown>>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const ssn of ssns) {
    const p = people.find((x) => normalizeSsn(x.ssn) === ssn);
    const phone = toInternationalPhone(p?.mobilephone || p?.workphone);
    if (phone) out.set(ssn, phone);
  }
  const missing = ssns.filter((s) => !out.has(s));
  if (missing.length) {
    try {
      const drivers = await resolveDriversBySsn({ ssns: missing });
      for (const [ssn, d] of drivers) {
        const phone = toInternationalPhone(d.phone);
        if (phone) out.set(ssn, phone);
      }
    } catch {
      // Drivers list unavailable: the email says there is no number.
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Preview (nothing is sent): today's shifts and what the alert would do.

export async function previewToday(now = Date.now()) {
  const settings = alertSettings();
  const { plans, punches } = await loadDay(now);
  const checks = checkShifts({ plans, punches, now, afterMinutes: settings.afterMinutes, judgeAt: 'due' }).filter(
    (c) => isoDate(c.startMs) === isoDate(now)
  );
  const missingSsns = Array.from(new Set(checks.filter((c) => c.status === 'missing').map((c) => c.ssn)));
  let people: Array<Record<string, unknown>> = [];
  try {
    people = (await fetchTimonPeople()) as unknown as Array<Record<string, unknown>>;
  } catch {
    // Phones then come from our Drivers list only.
  }
  const phones = await driverPhones(missingSsns, people);
  let sentKeys = new Set<string>();
  try {
    sentKeys = await loadAlertLogKeys();
  } catch {
    // Log list not readable yet; the setup check shows why.
  }
  return checks.map((c) => ({
    key: c.key,
    shift: c.shiftName,
    label: c.label,
    start: hhmm(c.startMs),
    due: hhmm(c.dueMs),
    driver: c.driverName,
    status: c.status,
    clockedInAt: c.clockedInAt != null ? hhmm(c.clockedInAt) : null,
    lateClockInAt: c.lateClockInAt != null ? hhmm(c.lateClockInAt) : null,
    alreadySent: sentKeys.has(c.key),
    message: c.status === 'missing' ? alertText(c, phones.get(c.ssn) || '') : null,
  }));
}

// ---------------------------------------------------------------------------
// The minute-by-minute check

const runState = {
  running: false,
  pausedUntil: 0,
  // Shifts already seen clocked in: no need to ask Tímon about them again.
  clockedIn: new Set<string>(),
  lastRunAt: null as number | null,
  lastError: '' as string,
  lastSent: [] as Array<{ at: number; key: string; to: string; status: string }>,
  sentKeys: null as Set<string> | null,
  attempts: new Map<string, number>(),
};

export function alertRunState() {
  return {
    lastRunAt: runState.lastRunAt,
    lastError: runState.lastError,
    lastSent: runState.lastSent.slice(-10),
  };
}

async function sendOne(check: ShiftCheck, phone: string, now: number): Promise<void> {
  const settings = alertSettings();
  const onDuty = await getOnDuty(now).catch(() => null);
  const dutyName = onDuty?.manager.name || '';
  const dutyEmail = onDuty?.manager.email || '';

  let to = '';
  let testNote = '';
  if (settings.testMode) {
    to = settings.testEmail;
    testNote = `TEST MODE – when live, this goes to ${dutyName ? `${dutyName} (${dutyEmail || 'no email in DutyManagers'})` : 'nobody: no manager on duty found'}.`;
  } else {
    to = dutyEmail;
  }
  if (!to) {
    throw new Error(settings.testMode ? 'DUTY_ALERTS_TEST_EMAIL is not set.' : 'No manager on duty with an email.');
  }

  const email = alertEmail({ check, phone, testNote: testNote || undefined });
  await sendAlertEmail(to, email.subject, email.html);

  runState.sentKeys?.add(check.key);
  runState.lastSent.push({ at: now, key: check.key, to: settings.testMode ? 'TEST' : dutyName, status: 'sent' });
  try {
    await writeAlertLog({
      key: check.key,
      shiftDate: isoDate(check.startMs),
      shift: check.shiftName,
      startTime: hhmm(check.startMs),
      driver: check.driverName,
      sentTo: settings.testMode ? `TEST (live: ${dutyName || 'nobody'})` : dutyName,
      status: settings.testMode ? 'test' : 'sent',
      message: email.text,
      sentAt: now,
    });
  } catch (err) {
    // Already sent and remembered in memory, so no repeat while the app runs.
    console.warn(`[duty-alerts] sent ${check.key} but could not write DutyAlertLog: ${errMsg(err)}`);
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runMissedClockInCheck(now = Date.now()): Promise<void> {
  const settings = alertSettings();
  if (!settings.enabled || runState.running || now < runState.pausedUntil) return;
  runState.running = true;
  runState.lastRunAt = now;
  try {
    // Never send without knowing what was sent before (no repeats after a restart).
    if (!runState.sentKeys) runState.sentKeys = await loadAlertLogKeys();

    const plans = await loadPlans(now);
    const isDue = (c: ShiftCheck) =>
      now - c.startMs <= settings.catchupMinutes * MIN && !runState.sentKeys!.has(c.key) && !runState.clockedIn.has(c.key);
    // Without clock-ins every assigned shift past its alert time counts as
    // "missing": if there are none, there is nothing to check this minute.
    const candidates = checkShifts({ plans, punches: [], now, afterMinutes: settings.afterMinutes }).filter(
      (c) => c.status === 'missing' && isDue(c)
    );
    if (!candidates.length) {
      runState.lastError = '';
      return;
    }

    const punches = await loadPunches(now);
    const checked = checkShifts({ plans, punches, now, afterMinutes: settings.afterMinutes });
    for (const c of checked) if (c.status === 'clocked-in') runState.clockedIn.add(c.key);
    if (runState.clockedIn.size > 5000) runState.clockedIn.clear();
    const due = checked.filter((c) => c.status === 'missing' && isDue(c));
    if (!due.length) {
      runState.lastError = '';
      return;
    }

    const people = (await fetchTimonPeople()) as unknown as Array<Record<string, unknown>>;
    const phones = await driverPhones(Array.from(new Set(due.map((c) => c.ssn))), people);

    for (const check of due) {
      if (await presentNow(check.ssn, people)) continue; // at work after all
      try {
        await sendOne(check, phones.get(check.ssn) || '', now);
      } catch (err) {
        const n = (runState.attempts.get(check.key) || 0) + 1;
        runState.attempts.set(check.key, n);
        console.warn(`[duty-alerts] could not send ${check.key} (attempt ${n}): ${errMsg(err)}`);
        if (n >= MAX_SEND_ATTEMPTS) {
          runState.sentKeys!.add(check.key);
          runState.lastSent.push({ at: now, key: check.key, to: '', status: 'failed' });
          await writeAlertLog({
            key: check.key,
            shiftDate: isoDate(check.startMs),
            shift: check.shiftName,
            startTime: hhmm(check.startMs),
            driver: check.driverName,
            sentTo: '',
            status: 'failed',
            message: `Not sent: ${errMsg(err)}`,
            sentAt: now,
          }).catch(() => undefined);
        }
      }
    }
    runState.lastError = '';
  } catch (err) {
    // Tímon or SharePoint not answering: send nothing (no false alarms), try again next minute.
    runState.lastError = errMsg(err);
    if (isHttpError(err) && err.status === 429) {
      runState.pausedUntil = now + TIMON_BACKOFF_MS;
      runState.lastError += ' (Tímon: too many requests, pausing 10 min)';
    }
    console.warn(`[duty-alerts] check skipped: ${runState.lastError}`);
  } finally {
    runState.running = false;
  }
}

export function startMissedClockInAlerts(): void {
  const settings = alertSettings();
  if (!settings.enabled) return;
  console.log(
    `[duty-alerts] on: ${settings.testMode ? 'TEST MODE (emails go to the test address only)' : 'LIVE (emails go to the manager on duty)'}, ` +
      `alert ${settings.afterMinutes} min after start, workspace=${settings.workspace}`
  );
  setTimeout(() => void runMissedClockInCheck(), 15_000);
  // Then 2 seconds past every whole minute, so an alert due at 14:10 goes out
  // at 14:10:02 (plus the time Tímon takes to answer).
  const tick = () => {
    void runMissedClockInCheck();
    setTimeout(tick, 60_000 - (Date.now() % 60_000) + 2_000);
  };
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 2_000);
}

// Send one made-up alert to the test address, to check delivery and looks.
export async function sendSampleAlert(): Promise<string> {
  const settings = alertSettings();
  if (!settings.testEmail) throw new Error('DUTY_ALERTS_TEST_EMAIL is not set.');
  const onDuty = await getOnDuty().catch(() => null);
  const start = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN - 10 * MIN;
  const check: ShiftCheck = {
    key: 'sample',
    timonId: 0,
    ssn: '',
    driverName: 'Sigurður Þór Guðmundsson',
    shiftName: '52-B Morgun',
    label: '52-B morning',
    startMs: start,
    dueMs: start + 10 * MIN,
    status: 'missing',
    clockedInAt: null,
  };
  const email = alertEmail({
    check,
    phone: '+354 000 0000',
    testNote: `SAMPLE – made-up driver. Right now the manager on duty is ${onDuty ? `${onDuty.manager.name} (${onDuty.manager.email || 'no email'})` : 'not found'}.`,
  });
  await sendAlertEmail(settings.testEmail, email.subject, email.html);
  return settings.testEmail;
}
