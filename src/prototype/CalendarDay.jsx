import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchClockStatus, fetchShifts } from '../data/backendApi';
import chevronLeft from './assets/chevron-left.svg';
import chevronRight from './assets/chevron-right.svg';
import chevronDown from './assets/chevron-down.svg';
import bars2 from './assets/bars-2.svg';
import './calendarDay.css';

// PROTOTYPE of the "Day" mode from Figma (Fleet scheduler — Design system,
// page "Calendar", frame "Day"). Not in the menu: open /prototype/day.
// Purpose (her annotation): "The manager can move routes to compare them. The
// point for now is to be able to see when a car is used and when a switch can
// happen." So: one column per route, shifts placed by time, columns can be
// dragged into any order, and clicking a bus shows every shift that bus has.
// Read only: nothing here changes a shift.

const NO_SHIFTS = [];
const HOUR_PX = 75; // as in the design
const DAY_MIN = 24 * 60;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return isoOf(new Date(y, m - 1, d + n));
};
const duration = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};
const hhmm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;

// "06:20–11:40" (or with a hyphen) -> minutes. An end before the start runs
// past midnight; it is drawn to the end of the day.
function parseTime(text) {
  const m = /(\d{1,2}):(\d{2})\s*[–—-]\s*(\d{1,2}):(\d{2})/.exec(String(text || ''));
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  let end = Number(m[3]) * 60 + Number(m[4]);
  if (end <= start) end += DAY_MIN;
  return { start, end, overnight: end > DAY_MIN };
}

const routeSort = (a, b) => a.localeCompare(b, 'is', { numeric: true });
const typeLabel = (type) => {
  const s = String(type || '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

// Side-by-side lanes when two shifts on the same route overlap.
function withLanes(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const laneEnds = [];
  for (const it of sorted) {
    let lane = laneEnds.findIndex((end) => end <= it.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(it.end);
    } else laneEnds[lane] = it.end;
    it.lane = lane;
  }
  for (const it of sorted) it.lanes = laneEnds.length;
  return sorted;
}

function readOrder(key) {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function saveOrder(key, order) {
  try {
    window.localStorage.setItem(key, JSON.stringify(order));
  } catch {
    // private window etc.: the order just isn't remembered
  }
}

function StatusBadge({ shift, clock }) {
  if (!shift.driverId) return <span className="pday-badge pday-badge--unassigned">UNASSIGNED</span>;
  if (!clock) return null;
  if (clock.status === 'on-shift') return <span className="pday-badge pday-badge--on">✓ On the clock</span>;
  if (clock.status === 'still-on-clock') return <span className="pday-badge pday-badge--still">⚠ Still on the clock</span>;
  if (clock.status === 'done') return <span className="pday-badge">Done</span>;
  return null;
}

export default function CalendarDay({ workspaceId }) {
  const navigate = useNavigate();
  const [date, setDate] = useState(() => isoOf(new Date()));
  const month = date.slice(0, 7);
  // Results are stored with the workspace/month (or day) they belong to, so a
  // change of day shows "Loading…" without resetting state inside an effect.
  const loadKey = `${workspaceId || ''}|${month}`;
  const [loaded, setLoaded] = useState({ key: '', shifts: [], error: '' });
  const loading = loaded.key !== loadKey;
  const monthShifts = loading ? NO_SHIFTS : loaded.shifts;
  const error = loading ? '' : loaded.error;
  const clockKey = `${workspaceId || ''}|${date}`;
  const [clock, setClock] = useState({ key: '', byId: {} });
  const clockById = clock.key === clockKey ? clock.byId : {};
  const [selectedBus, setSelectedBus] = useState('');
  const orderKey = `fleetScheduler.prototype.dayOrder.${workspaceId || 'default'}`;
  const [orderState, setOrderState] = useState(() => ({ key: orderKey, order: readOrder(orderKey) }));
  const order = orderState.key === orderKey ? orderState.order : readOrder(orderKey);
  const setOrder = useCallback((next) => setOrderState({ key: orderKey, order: next }), [orderKey]);
  const [dragRoute, setDragRoute] = useState('');
  const [dropRoute, setDropRoute] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    let alive = true;
    fetchShifts({ workspaceId, month })
      .then((s) => alive && setLoaded({ key: loadKey, shifts: Array.isArray(s) ? s : [], error: '' }))
      .catch((e) => alive && setLoaded({ key: loadKey, shifts: [], error: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
  }, [workspaceId, month, loadKey]);

  const todayIso = isoOf(new Date());
  useEffect(() => {
    if (date > todayIso) return undefined;
    let alive = true;
    fetchClockStatus({ workspaceId, from: date, to: date })
      .then((byId) => alive && setClock({ key: clockKey, byId: byId || {} }))
      .catch(() => undefined); // badges are extra; the day still shows
    return () => {
      alive = false;
    };
  }, [workspaceId, date, todayIso, clockKey]);

  // Every route in the month, so the columns don't jump around from day to day.
  const routes = useMemo(() => {
    const all = Array.from(new Set(monthShifts.map((s) => String(s.route || '').trim()).filter(Boolean))).sort(routeSort);
    const known = order.filter((r) => all.includes(r));
    return [...known, ...all.filter((r) => !known.includes(r))];
  }, [monthShifts, order]);

  const dayShifts = useMemo(
    () =>
      monthShifts
        .filter((s) => String(s.date || '').slice(0, 10) === date)
        .map((s) => {
          const t = parseTime(s.time);
          return t ? { shift: s, ...t, bus: String(s.defaultBus || '').trim() } : null;
        })
        .filter(Boolean),
    [monthShifts, date]
  );

  const byRoute = useMemo(() => {
    const map = new Map(routes.map((r) => [r, []]));
    for (const it of dayShifts) map.get(String(it.shift.route || '').trim())?.push(it);
    for (const [r, items] of map) map.set(r, withLanes(items));
    return map;
  }, [routes, dayShifts]);

  // Open the day a little before the first shift (or at 05:00).
  const firstStart = dayShifts.length ? Math.min(...dayShifts.map((d) => d.start)) : 5 * 60;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = Math.max(0, ((Math.min(firstStart, 5 * 60) - 30) / 60) * HOUR_PX);
  }, [date, firstStart, loading]);

  const busUse = useMemo(() => {
    if (!selectedBus) return [];
    return dayShifts.filter((d) => d.bus === selectedBus).sort((a, b) => a.start - b.start);
  }, [dayShifts, selectedBus]);

  const moveRoute = useCallback(
    (from, to) => {
      if (!from || !to || from === to) return;
      const next = routes.filter((r) => r !== from);
      next.splice(next.indexOf(to) + (routes.indexOf(from) < routes.indexOf(to) ? 1 : 0), 0, from);
      setOrder(next);
      saveOrder(orderKey, next);
    },
    [routes, orderKey, setOrder]
  );

  const nudge = (route, dir) => {
    const i = routes.indexOf(route);
    const j = i + dir;
    if (j < 0 || j >= routes.length) return;
    const next = [...routes];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    saveOrder(orderKey, next);
  };

  const title = new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const isToday = date === todayIso;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div className="pday">
      <div className="pday__header">
        <div className="pday__left">
          <button type="button" className="pday__btn" onClick={() => setDate(todayIso)}>
            Today
          </button>
          <div className="pday__arrows">
            <button type="button" className="pday__icon" aria-label="Previous day" onClick={() => setDate((d) => addDays(d, -1))}>
              <img src={chevronLeft} width="16" height="16" alt="" />
            </button>
            <button type="button" className="pday__icon" aria-label="Next day" onClick={() => setDate((d) => addDays(d, 1))}>
              <img src={chevronRight} width="16" height="16" alt="" />
            </button>
          </div>
          <h1 className="pday__title">{title}</h1>
          {loading ? <span className="pday__muted">Loading…</span> : null}
        </div>
        <label className="pday__view">
          <select
            value="day"
            aria-label="View"
            onChange={(e) => {
              if (e.target.value !== 'day') navigate('/');
            }}
          >
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="two-weeks">Two weeks</option>
          </select>
          <img src={chevronDown} width="16" height="16" alt="" />
        </label>
      </div>

      {error ? <div className="pday__error">Could not load shifts: {error}</div> : null}

      {selectedBus ? (
        <div className="pday__busbar" role="status">
          <strong>{selectedBus}</strong>
          {busUse.length ? (
            <span>
              {busUse.map((u, i) => {
                const prev = busUse[i - 1];
                const gap = prev ? u.start - prev.end : 0;
                return (
                  <span key={u.shift.id}>
                    {prev ? (
                      gap > 0 ? (
                        <span className="pday__busbar-free">{`  → free ${duration(gap)} →  `}</span>
                      ) : (
                        <span className="pday__busbar-clash">{'  ⚠ overlaps  '}</span>
                      )
                    ) : null}
                    {`${u.shift.route} ${hhmm(u.start)}–${hhmm(u.end % DAY_MIN)}`}
                  </span>
                );
              })}
            </span>
          ) : (
            <span>Not used this day</span>
          )}
          <button type="button" className="pday__btn pday__btn--small" onClick={() => setSelectedBus('')}>
            Clear
          </button>
        </div>
      ) : null}

      <div className="pday__scroll" ref={scrollRef}>
        <div className="pday__grid" style={{ gridTemplateColumns: `89px repeat(${routes.length}, minmax(172px, 1fr))` }}>
          {/* header row */}
          <div className="pday__corner">GMT</div>
          {routes.map((route) => (
            <div
              key={route}
              className={`pday__colhead${dragRoute === route ? ' is-dragging' : ''}${dropRoute === route && dragRoute !== route ? ' is-drop' : ''}`}
              draggable
              onDragStart={(e) => {
                setDragRoute(route);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', route);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDropRoute(route);
              }}
              onDragLeave={() => setDropRoute((r) => (r === route ? '' : r))}
              onDrop={(e) => {
                e.preventDefault();
                moveRoute(e.dataTransfer.getData('text/plain') || dragRoute, route);
                setDragRoute('');
                setDropRoute('');
              }}
              onDragEnd={() => {
                setDragRoute('');
                setDropRoute('');
              }}
            >
              <span
                className="pday__handle"
                tabIndex={0}
                role="button"
                aria-label={`Move ${route} (arrow keys)`}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') nudge(route, -1);
                  if (e.key === 'ArrowRight') nudge(route, 1);
                }}
              >
                <img src={bars2} width="16" height="16" alt="" />
              </span>
              <span className="pday__route">{route}</span>
              <span className="pday__handle-spacer" />
            </div>
          ))}

          {/* time column */}
          <div className="pday__times" style={{ height: 24 * HOUR_PX }}>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="pday__time" style={{ top: h * HOUR_PX }}>
                {pad(h)}:00
              </div>
            ))}
          </div>

          {/* route columns */}
          {routes.map((route) => (
            <div key={route} className="pday__col" style={{ height: 24 * HOUR_PX }}>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="pday__hourline" style={{ top: h * HOUR_PX }} />
              ))}
              {isToday ? <div className="pday__now" style={{ top: (nowMin / 60) * HOUR_PX }} /> : null}
              {(byRoute.get(route) || []).map((it) => {
                const s = it.shift;
                const end = Math.min(it.end, DAY_MIN);
                const dim = selectedBus && it.bus !== selectedBus;
                const hit = selectedBus && it.bus === selectedBus;
                return (
                  <div
                    key={s.id}
                    className={`pday__card${dim ? ' is-dim' : ''}${hit ? ' is-hit' : ''}${!s.driverId ? ' is-unassigned' : ''}`}
                    style={{
                      top: (it.start / 60) * HOUR_PX,
                      height: Math.max(36, ((end - it.start) / 60) * HOUR_PX - 4),
                      left: `calc(6px + (100% - 12px) * ${it.lane / it.lanes})`,
                      width: `calc((100% - 12px) / ${it.lanes} - ${it.lanes > 1 ? 4 : 0}px)`,
                    }}
                  >
                    <div className="pday__card-name">
                      {String(s.route || '').replace(/-/g, '')} {typeLabel(s.shiftType)}
                    </div>
                    <div className="pday__card-time">
                      {hhmm(it.start)}–{hhmm(it.end % DAY_MIN)}
                      {it.overnight ? ' (+1)' : ''}
                    </div>
                    {it.bus ? (
                      <button
                        type="button"
                        className="pday__card-bus"
                        title="Show every shift this bus has today"
                        onClick={() => setSelectedBus((b) => (b === it.bus ? '' : it.bus))}
                      >
                        {it.bus}
                      </button>
                    ) : (
                      <div className="pday__card-bus pday__card-bus--none">No bus</div>
                    )}
                    <StatusBadge shift={s} clock={clockById[s.token || s.id]} />
                    {s.driverName ? <div className="pday__card-driver">{s.driverName}</div> : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
