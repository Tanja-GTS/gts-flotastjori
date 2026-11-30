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
