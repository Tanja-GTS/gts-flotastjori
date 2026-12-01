const SAMPLE_DATA = String(import.meta.env?.VITE_SAMPLE_DATA || '').trim() === 'true';

function getBaseUrl() {
  // When running `vite dev`, we proxy `/api` to the backend.
  // If you ever deploy separately, set VITE_BACKEND_URL (e.g. https://api.example.com).
  const base = (import.meta.env?.VITE_BACKEND_URL || '').trim();
  return base;
}

async function getAccessToken() {
  // Optional auth: if Entra config isn't present, run unauthenticated.
  const tenantId = (import.meta.env?.VITE_ENTRA_TENANT_ID || '').trim();
  const clientId = (import.meta.env?.VITE_ENTRA_CLIENT_ID || '').trim();
  const apiScope = (import.meta.env?.VITE_ENTRA_API_SCOPE || '').trim();
  if (!tenantId || !clientId || !apiScope) return '';

  // Dynamic import keeps the app working even if auth isn't configured.
  const { getMsalAccessToken } = await import('../auth/msal.js');
  return getMsalAccessToken({ apiScope });
}

async function withAuth(init = {}) {
  const token = await getAccessToken().catch(() => '');
  if (!token) return init;

  const headers = new Headers(init.headers || {});
  if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return { ...init, headers };
}

export const MAINTENANCE_EVENT = 'fleet:maintenance';

async function fetchJson(url, init) {
  // Local preview with made-up data, no backend needed: VITE_SAMPLE_DATA=true.
  if (SAMPLE_DATA) {
    const { sampleResponse } = await import('./sampleData.js');
    return sampleResponse(url, init);
  }

  let res;
  try {
    res = await fetch(url, await withAuth(init));
  } catch (e) {
    // Network errors (no response at all).
    const raw = e instanceof Error ? e.message : String(e);
    if (/failed to fetch/i.test(raw)) {
      throw new Error(
        `Backend not reachable (${String(url)}). ` +
          `Start it with \`npm run dev:reset\` (recommended). ` +
          `If you still get this, run backend+frontend in two terminals: ` +
          `\`npm run backend:dev\` and \`npm run dev:frontend\` (backend port 4000).`
      );
    }
    throw e instanceof Error ? e : new Error(raw);
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');

  // Maintenance mode (see backend/src/middleware/maintenance.ts). Tell the app
  // so it shows the maintenance screen, or the reminder banner when this
  // browser is let in to do the work.
  if (typeof window !== 'undefined') {
    if (res.status === 503 && body && typeof body === 'object' && body.code === 'maintenance') {
      window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT, { detail: { state: 'on', message: body.message || '' } }));
    } else if (res.headers.get('x-maintenance-mode') === 'bypass') {
      window.dispatchEvent(new CustomEvent(MAINTENANCE_EVENT, { detail: { state: 'bypass' } }));
    }
  }

  if (!res.ok) {
    // Prefer backend-provided structured errors.
    if (body && typeof body === 'object') {
      const err = body;
      const msg =
        (typeof err.error === 'string' && err.error) ||
        (typeof err.message === 'string' && err.message) ||
        (typeof err.details === 'string' && err.details) ||
        `HTTP ${res.status}`;
      const hint = typeof err.hint === 'string' && err.hint ? `\n${err.hint}` : '';
      throw new Error(`${msg}${hint}`);
    }

    const text = typeof body === 'string' ? body : '';
    // Vite proxy / connection-refused cases often surface as plain text with a 500.
    if (/ECONNREFUSED|connect ECONNREFUSED|socket hang up|proxy error/i.test(text)) {
      throw new Error(
        `Backend not reachable (${String(url)}). ` +
          `Start it with \`npm run dev:reset\` (recommended). ` +
          `If you still get this, run backend+frontend in two terminals: ` +
          `\`npm run backend:dev\` and \`npm run dev:frontend\` (backend port 4000).`
      );
    }

    // Vite proxy can return a plain-text 500 with an empty body when the target is down.
    if (
      res.status === 500 &&
      (!text || !String(text).trim()) &&
      typeof url === 'string' &&
      url.includes('/api/')
    ) {
      throw new Error(
        `Backend not reachable (${String(url)}). ` +
          `Start it with \`npm run dev:reset\` (recommended). ` +
          `If you still get this, run backend+frontend in two terminals: ` +
          `\`npm run backend:dev\` and \`npm run dev:frontend\` (backend port 4000).`
      );
    }

    // If the backend returned a useful non-JSON error, show a trimmed version.
    const trimmed = String(text || '').trim();
    if (trimmed) {
      const firstLine = trimmed.split(/\r?\n/)[0];
      throw new Error(firstLine.slice(0, 240));
    }

    throw new Error(`HTTP ${res.status}`);
  }

  return body;
}

export async function fetchShifts({ workspaceId, month }) {
  const base = getBaseUrl();
  const qs = new URLSearchParams();
  if (workspaceId) qs.set('workspaceId', workspaceId);
  if (month) qs.set('month', month);

  const data = await fetchJson(`${base}/api/shifts?${qs.toString()}`);
  return data.shifts || [];
}

// Clock-in status for every assigned shift dated from..to (YYYY-MM-DD).
export async function fetchClockStatus({ workspaceId, from, to }) {
  const base = getBaseUrl();
  const qs = new URLSearchParams();
  if (workspaceId) qs.set('workspaceId', workspaceId);
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);

  const data = await fetchJson(`${base}/api/timon/clock-status?${qs.toString()}`);
  return data.byShiftId || {};
}

export async function generateShifts({ workspaceId, month }) {
  const base = getBaseUrl();
  const qs = new URLSearchParams();
  if (workspaceId) qs.set('workspaceId', workspaceId);
  if (month) qs.set('month', month);

  return fetchJson(`${base}/api/generate/shifts?${qs.toString()}`, { method: 'POST' });
}

// Seasons with their printable sheets (route + shift type + days + trips).
export async function fetchTimetables({ workspaceId }) {
  const base = getBaseUrl();
  const qs = new URLSearchParams();
  if (workspaceId) qs.set('workspaceId', workspaceId);
  const data = await fetchJson(`${base}/api/timetables?${qs.toString()}`);
  return data.seasons || [];
}

// fresh: read SharePoint now instead of the saved copy.
export async function fetchBuses({ fresh = false } = {}) {
  return (await fetchBusesPage({ fresh })).buses;
}

// For the Buses page: the buses plus which fields have a column in SharePoint
// ({ route, plate, busNumber, type, capacity } -> true/false; null if unknown).
export async function fetchBusesPage({ fresh = false } = {}) {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/buses${fresh ? '?fresh=1' : ''}`);
  return { buses: data.buses || [], columns: data.columns || null };
}

// fields: { route, plate, busNumber, type, capacity } — any of them.
export async function createBus(fields) {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/buses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  return data.bus;
}

// changes: only the fields to change, e.g. { capacity: '50' }. Fields left out
// are not touched.
export async function updateBus(id, changes) {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/buses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  });
  return data.bus;
}

export async function deleteBus(id) {
  const base = getBaseUrl();
  await fetchJson(`${base}/api/buses/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchDrivers() {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/drivers`);
  return data.drivers || [];
}

export async function createDriver({ name, email, phone, ssn }) {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/drivers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, phone, ssn }),
  });
  return data.driver;
}

export async function updateDriver(id, { name, email, phone, ssn }) {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/drivers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, phone, ssn }),
  });
  return data.driver;
}

export async function fetchWorkspaces() {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/workspaces`);
  return data.workspaces || [];
}

export async function fetchShiftById(id) {
  const base = getBaseUrl();
  const data = await fetchJson(`${base}/api/shifts/${encodeURIComponent(id)}`);
  return data.shift || null;
}

export async function assignDriverAndEmail({ shiftId, driverId }) {
  const base = getBaseUrl();
  return fetchJson(`${base}/api/shifts/${encodeURIComponent(shiftId)}/assign-and-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driverId }),
  });
}

export async function assignDriverOnly({ shiftId, driverId }) {
  const base = getBaseUrl();
  return fetchJson(`${base}/api/shifts/${encodeURIComponent(shiftId)}/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driverId }),
  });
}

// Assign + email for the whole week-group (weekdays or weekend) that the clicked shift belongs to.
export async function assignWeekAndEmail({ shiftId, driverId }) {
  const base = getBaseUrl();
  return fetchJson(`${base}/api/shifts/${encodeURIComponent(shiftId)}/assign-week-and-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driverId }),
  });
}

export async function assignWeekOnly({ shiftId, driverId }) {
  const base = getBaseUrl();
  return fetchJson(`${base}/api/shifts/${encodeURIComponent(shiftId)}/assign-week`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driverId }),
  });
}

export async function confirmShift({ shiftId, status }) {
  const base = getBaseUrl();
  return fetchJson(`${base}/api/shifts/${encodeURIComponent(shiftId)}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
}

// Manager on duty + missed clock-in alerts (test page /duty-check).
export async function fetchDutyCheck() {
  return fetchJson(`${getBaseUrl()}/api/duty/check`);
}

export async function fetchDutyPreview() {
  const data = await fetchJson(`${getBaseUrl()}/api/duty/preview`);
  return data.shifts || [];
}

export async function sendDutyTestEmail() {
  return fetchJson(`${getBaseUrl()}/api/duty/test-email`, { method: 'POST' });
}

// The "Manager on duty" page and the info line in the header.
export async function fetchDutyNow() {
  return fetchJson(`${getBaseUrl()}/api/duty/now`);
}

export async function fetchDutySchedule() {
  return fetchJson(`${getBaseUrl()}/api/duty/schedule`);
}

// { managerId, start, end, note }; start/end as "YYYY-MM-DDTHH:mm" (Iceland time = UTC).
export async function createDutyChange(change) {
  return fetchJson(`${getBaseUrl()}/api/duty/changes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  });
}

export async function deleteDutyChange(id) {
  return fetchJson(`${getBaseUrl()}/api/duty/changes/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// "Bókanir": read-only booking lookup (see backend/src/routes/bokanir.ts).
export async function fetchBookings(filters = {}) {
  const qs = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v != null && String(v).trim() !== '') qs.set(k, String(v).trim());
  });
  return fetchJson(`${getBaseUrl()}/api/bokanir?${qs.toString()}`);
}

export async function fetchBooking(id) {
  return fetchJson(`${getBaseUrl()}/api/bokanir/${encodeURIComponent(id)}`);
}

export async function fetchBookingLists() {
  return fetchJson(`${getBaseUrl()}/api/bokanir/listar`);
}
