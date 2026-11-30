import type { Request, Response } from 'express';
import { sendApiError } from './apiError';
import {
  checkDutyLists,
  createChange,
  deleteChange,
  dutySchedule,
  loadChanges,
  loadManagers,
  nextDutyStart,
  rotationFirst,
  rotationManagers,
  rotationStartMs,
  whoIsOnDuty,
} from '../services/dutyService';
import {
  alertRunState,
  alertSettings,
  previewToday,
  sendSampleAlert,
} from '../services/missedClockInService';
import { optionalEnv } from '../utils/env';

const DAY_MS = 24 * 60 * 60 * 1000;

function signedInEmail(res: Response): string {
  const user = (res.locals.user || {}) as { preferred_username?: unknown };
  return String(user.preferred_username || '').trim().toLowerCase();
}

function signedInName(res: Response): string {
  const user = (res.locals.user || {}) as { name?: unknown };
  return String(user.name || '').trim();
}

function authOn(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(optionalEnv('AUTH_ENABLED', '').trim().toLowerCase());
}

// Who may change the duty schedule: the managers in DutyManagers, plus any
// extra emails in DUTY_EDITORS (comma separated). Without sign-in (local dev)
// everyone may.
function canEditDuty(res: Response, managers: Array<{ email: string; active: boolean }>): boolean {
  const email = signedInEmail(res);
  if (!email) return !authOn();
  const extra = optionalEnv('DUTY_EDITORS', '')
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(email) || managers.some((m) => m.active && m.email === email);
}

function iso(ms: number | null | undefined): string | null {
  return ms == null ? null : new Date(ms).toISOString();
}

// GET /api/duty/now - the line at the top of the app.
export async function getDutyNow(_req: Request, res: Response) {
  try {
    const now = Date.now();
    const [managers, changes] = await Promise.all([loadManagers(), loadChanges()]);
    const startMs = rotationStartMs();
    const onDuty = whoIsOnDuty(now, managers, changes, startMs);
    const me = managers.find((m) => m.email && m.email === signedInEmail(res)) || null;
    const myNext = me ? nextDutyStart(me.id, now, managers, changes, startMs) : null;
    res.json({
      ok: true,
      // On unless DUTY_INFO_LINE=false.
      showInfoLine: !['0', 'false', 'no', 'off'].includes(optionalEnv('DUTY_INFO_LINE', '').trim().toLowerCase()),
      editUrl: optionalEnv('DUTY_EDIT_URL', '').trim() || null,
      onDuty: onDuty ? { name: onDuty.manager.name, until: iso(onDuty.to), source: onDuty.source } : null,
      me: me
        ? {
            name: me.name,
            onDutyNow: onDuty?.manager.id === me.id,
            nextStart: iso(myNext),
            daysUntilNext: myNext != null ? Math.ceil((myNext - now) / DAY_MS) : null,
          }
        : null,
    });
  } catch (err) {
    sendApiError(res, err);
  }
}

// GET /api/duty/check - everything needed to test the setup, in one place.
export async function getDutyCheck(_req: Request, res: Response) {
  try {
    const settings = alertSettings();
    const startMs = rotationStartMs();
    const result: Record<string, unknown> = {
      ok: true,
      settings: {
        alertsOn: settings.enabled,
        mode: settings.testMode ? 'test' : 'live',
        testEmailSet: settings.testEmailSet,
        afterMinutes: settings.afterMinutes,
        workspace: settings.workspace,
        rotationStart: iso(startMs),
        rotationFirst: rotationFirst() || null,
        senderMailboxSet: settings.senderSet,
        sender: settings.sender,
        timonSet: settings.timonSet,
      },
      run: alertRunState(),
    };

    try {
      result.lists = await checkDutyLists();
    } catch (err) {
      result.lists = { problems: [{ list: '-', message: err instanceof Error ? err.message : String(err) }], lists: {} };
    }

    try {
      const [managers, changes] = await Promise.all([loadManagers({ fresh: true }), loadChanges({ fresh: true })]);
      const now = Date.now();
      result.managers = managers.map((m) => ({
        name: m.name,
        email: m.email,
        hasMobile: Boolean(m.mobile),
        active: m.active,
        workspace: m.workspace,
        order: m.order,
      }));
      result.inRotation = rotationManagers(managers).map((m) => m.name);
      const first = rotationFirst();
      result.rotationFirstFound = !first || rotationManagers(managers).some((m) => m.name.toLowerCase() === first || m.email === first);
      const onDuty = whoIsOnDuty(now, managers, changes, startMs);
      result.onDutyNow = onDuty ? { name: onDuty.manager.name, from: iso(onDuty.from), to: iso(onDuty.to), source: onDuty.source } : null;

      // The next 6 weeks as the app sees them (rotation + changes).
      const weeks: Array<{ from: string | null; name: string | null }> = [];
      if (startMs != null) {
        const week = 7 * DAY_MS;
        const first = startMs + Math.floor((now - startMs) / week) * week;
        for (let i = 0; i < 6; i += 1) {
          const at = first + i * week;
          weeks.push({ from: iso(at), name: whoIsOnDuty(at, managers, [], startMs)?.manager.name || null });
        }
      }
      result.rotation = weeks;
      result.changes = changes
        .filter((c) => c.end > now - 7 * DAY_MS)
        .sort((a, b) => a.start - b.start)
        .map((c) => ({
          name: managers.find((m) => m.id === c.managerId)?.name || '?',
          from: iso(c.start),
          to: iso(c.end),
          note: c.note,
        }));
    } catch (err) {
      result.managersError = err instanceof Error ? err.message : String(err);
    }

    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}

// GET /api/duty/preview - today's shifts and what the alert would do. Sends nothing.
export async function getDutyPreview(_req: Request, res: Response) {
  try {
    res.json({ ok: true, shifts: await previewToday() });
  } catch (err) {
    sendApiError(res, err);
  }
}

// POST /api/duty/test-email - one made-up alert to the test address.
export async function postDutyTestEmail(_req: Request, res: Response) {
  try {
    const to = await sendSampleAlert();
    res.json({ ok: true, sentTo: to });
  } catch (err) {
    sendApiError(res, err);
  }
}

// GET /api/duty/schedule - the page "Manager on duty": weeks ahead and changes.
export async function getDutySchedule(_req: Request, res: Response) {
  try {
    const now = Date.now();
    const [managers, changes] = await Promise.all([loadManagers({ fresh: true }), loadChanges({ fresh: true })]);
    const startMs = rotationStartMs();
    const onDuty = whoIsOnDuty(now, managers, changes, startMs);
    const nameOf = (id: string | null) => managers.find((m) => m.id === id)?.name || null;
    res.json({
      ok: true,
      canEdit: canEditDuty(res, managers),
      signedInAs: signedInEmail(res) || null,
      rotationSet: startMs != null,
      managers: rotationManagers(managers).map((m) => ({ id: m.id, name: m.name })),
      onDuty: onDuty ? { name: onDuty.manager.name, until: iso(onDuty.to), source: onDuty.source } : null,
      weeks: dutySchedule(now, 8, managers, changes, startMs).map((w) => ({
        from: iso(w.from),
        to: iso(w.to),
        rotation: nameOf(w.rotationManagerId),
        segments: w.segments.map((sg) => ({
          from: iso(sg.from),
          to: iso(sg.to),
          name: nameOf(sg.managerId),
          changed: sg.source === 'change',
        })),
      })),
      changes: changes
        .filter((c) => c.end > now)
        .sort((a, b) => a.start - b.start)
        .map((c) => ({ id: c.id, name: nameOf(c.managerId) || '?', from: iso(c.start), to: iso(c.end), note: c.note })),
    });
  } catch (err) {
    sendApiError(res, err);
  }
}

function parseUtc(value: unknown): number | null {
  const s = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
  // Iceland is UTC: "2026-12-24T16:00" from the form is read as UTC.
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(ms) ? ms : null;
}

// POST /api/duty/changes { managerId, start, end, note }
export async function postDutyChange(req: Request, res: Response) {
  try {
    const managers = await loadManagers({ fresh: true });
    if (!canEditDuty(res, managers)) {
      res.status(403).json({ ok: false, error: 'Only the managers in DutyManagers can change who is on duty.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const manager = rotationManagers(managers).find((m) => m.id === String(body.managerId ?? ''));
    const start = parseUtc(body.start);
    const end = parseUtc(body.end);
    if (!manager) return void res.status(400).json({ ok: false, error: 'Pick a manager.' });
    if (start == null || end == null) return void res.status(400).json({ ok: false, error: 'Fill in both From and To.' });
    if (end <= start) return void res.status(400).json({ ok: false, error: 'To must be after From.' });
    if (end <= Date.now()) return void res.status(400).json({ ok: false, error: 'This change is already over.' });
    if (end - start > 92 * DAY_MS) return void res.status(400).json({ ok: false, error: 'A change can be at most 3 months long.' });

    const note = String(body.note ?? '').trim();
    const by = signedInName(res) || signedInEmail(res);
    const title = [note, by ? `(by ${by})` : ''].filter(Boolean).join(' ') || 'Change';
    const id = await createChange({ managerId: manager.id, start, end, note: title });
    res.json({ ok: true, id });
  } catch (err) {
    sendApiError(res, err);
  }
}

// DELETE /api/duty/changes/:id
export async function deleteDutyChange(req: Request, res: Response) {
  try {
    const [managers, changes] = await Promise.all([loadManagers({ fresh: true }), loadChanges({ fresh: true })]);
    if (!canEditDuty(res, managers)) {
      res.status(403).json({ ok: false, error: 'Only the managers in DutyManagers can change who is on duty.' });
      return;
    }
    const id = String(req.params.id || '');
    if (!changes.some((c) => c.id === id)) return void res.status(404).json({ ok: false, error: 'That change is not there any more.' });
    await deleteChange(id);
    res.json({ ok: true });
  } catch (err) {
    sendApiError(res, err);
  }
}
