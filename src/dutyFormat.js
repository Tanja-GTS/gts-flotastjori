// Shared by the duty page and the header line.

// Sent after a change is saved or removed, so the header line updates at once.
export const DUTY_CHANGED_EVENT = 'duty:changed';

// Iceland is UTC all year, so duty times are always shown in UTC.
export function formatDutyTime(iso, locale, { withDay = true } = {}) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString(locale, {
    timeZone: 'UTC',
    ...(withDay ? { weekday: 'short', day: 'numeric', month: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

// Handovers are always at 16:00, so only the day is shown, e.g. "Fri 4 Dec".
// Any other time (an old change) is still shown.
export const HANDOVER_TIME = '16:00';

export function formatDutyDay(iso, locale) {
  if (!iso) return '–';
  const d = new Date(iso);
  const day = d.toLocaleDateString(locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  const hhmm = d.toISOString().slice(11, 16);
  return hhmm === HANDOVER_TIME ? day : `${day}, ${hhmm}`;
}
