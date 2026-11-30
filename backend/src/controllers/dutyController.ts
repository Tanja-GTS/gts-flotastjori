import type { Request, Response } from 'express';
import { sendApiError } from './apiError';
import {
  checkDutyLists,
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
      showInfoLine: ['1', 'true', 'yes', 'on'].includes(optionalEnv('DUTY_INFO_LINE', '').trim().toLowerCase()),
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
