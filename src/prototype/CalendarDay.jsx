import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
// picked up and moved, and clicking a bus shows every shift that bus has.
//
// Time runs on without stopping at midnight: scrolling down goes into the next
// day, up into the day before (summer shifts end at 00:30, holiday shifts can
// start at 03:00). Days are added as you scroll.
// Read only: nothing here changes a shift.

const HOUR_PX = 75; // as in the design
const DAY_MIN = 24 * 60;
const DAY_PX = 24 * HOUR_PX;
const EDGE_PX = 6 * HOUR_PX; // add a day when you get this close to the end
const MAX_DAYS = 14; // keep at most this many days on the page
const DRAG_START_PX = 4; // a press that moves less than this is not a drag
const SETTLE_MS = 200;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return isoOf(new Date(y, m - 1, d + n));
};
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const hhmm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const duration = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};
const dayLabel = (iso, opts) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', opts);

// "06:20–11:40" (or with a hyphen) -> minutes. An end before the start runs
// past midnight into the next day.
function parseTime(text) {
  const m = /(\d{1,2}):(\d{2})\s*[–—-]\s*(\d{1,2}):(\d{2})/.exec(String(text || ''));
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  let end = Number(m[3]) * 60 + Number(m[4]);
  if (end <= start) end += DAY_MIN;
  return { start, end };
}

const routeSort = (a, b) => a.localeCompare(b, 'is', { numeric: true });
const typeLabel = (type) => {
  const s = String(type || '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

// Side-by-side lanes when two shifts on the same route overlap.
// (Placeholder: her design for overlapping morning/evening is coming.)
function withLanes(items) {
  const sorted = [...items].sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  const laneEnds = [];
  for (const it of sorted) {
    let lane = laneEnds.findIndex((end) => end <= it.top);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(it.bottom);
    } else laneEnds[lane] = it.bottom;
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
  const todayIso = isoOf(new Date());
  const ws = workspaceId || '';

  // The days on the page: from `start` to `end`, one under the other.
  const [win, setWin] = useState(() => ({ start: addDays(todayIso, -1), end: addDays(todayIso, 1) }));
  const [visibleDay, setVisibleDay] = useState(todayIso);
  const days = useMemo(() => {
    const n = daysBetween(win.start, win.end) + 1;
    return Array.from({ length: n }, (_, i) => addDays(win.start, i));
  }, [win]);

  // ---- data: every month the page touches (plus the day before, for shifts that run past midnight)
  const months = useMemo(
    () => Array.from(new Set([addDays(win.start, -1), ...days].map((d) => d.slice(0, 7)))),
    [win.start, days]
  );
  const [monthData, setMonthData] = useState({});
  const inflight = useRef(new Set());
  useEffect(() => {
    for (const m of months) {
      const key = `${ws}|${m}`;
      if (monthData[key] || inflight.current.has(key)) continue;
      inflight.current.add(key);
      fetchShifts({ workspaceId, month: m })
        .then((s) => setMonthData((prev) => ({ ...prev, [key]: { shifts: Array.isArray(s) ? s : [], error: '' } })))
        .catch((e) =>
          setMonthData((prev) => ({ ...prev, [key]: { shifts: [], error: e instanceof Error ? e.message : String(e) } }))
        )
        .finally(() => inflight.current.delete(key));
    }
  }, [months, ws, workspaceId, monthData]);
  const loading = months.some((m) => !monthData[`${ws}|${m}`]);
  const error = months.map((m) => monthData[`${ws}|${m}`]?.error).find(Boolean) || '';
  const allShifts = useMemo(() => months.flatMap((m) => monthData[`${ws}|${m}`]?.shifts || []), [months, monthData, ws]);

  // Clock-in badges, fetched once per day (today and earlier).
  const [clockByDay, setClockByDay] = useState({});
  const clockInflight = useRef(new Set());
  useEffect(() => {
    for (const d of days) {
      const key = `${ws}|${d}`;
      if (d > todayIso || clockByDay[key] || clockInflight.current.has(key)) continue;
      clockInflight.current.add(key);
      fetchClockStatus({ workspaceId, from: d, to: d })
        .then((byId) => setClockByDay((prev) => ({ ...prev, [key]: byId || {} })))
        .catch(() => setClockByDay((prev) => ({ ...prev, [key]: {} }))) // badges are extra
        .finally(() => clockInflight.current.delete(key));
    }
  }, [days, ws, workspaceId, todayIso, clockByDay]);

  // ---- columns
  const orderKey = `fleetScheduler.prototype.dayOrder.${ws || 'default'}`;
  const [orderState, setOrderState] = useState(() => ({ key: orderKey, order: readOrder(orderKey) }));
  const order = orderState.key === orderKey ? orderState.order : readOrder(orderKey);
  const commitOrder = useCallback(
    (next) => {
      setOrderState({ key: orderKey, order: next });
      saveOrder(orderKey, next);
    },
    [orderKey]
  );
  // Every route in the loaded months, so columns don't come and go from day to day.
  const routes = useMemo(() => {
    const all = Array.from(new Set(allShifts.map((s) => String(s.route || '').trim()).filter(Boolean))).sort(routeSort);
    const known = order.filter((r) => all.includes(r));
    return [...known, ...all.filter((r) => !known.includes(r))];
  }, [allShifts, order]);

  // ---- shifts placed on the continuous time line (minutes from `win.start` 00:00)
  const items = useMemo(() => {
    const first = addDays(win.start, -1);
    const totalMin = days.length * DAY_MIN;
    const seen = new Set();
    const out = [];
    for (const s of allShifts) {
      const date = String(s.date || '').slice(0, 10);
      if (date < first || date > win.end || seen.has(s.id)) continue;
      const t = parseTime(s.time);
      if (!t) continue;
      const base = daysBetween(win.start, date) * DAY_MIN;
      const top = base + t.start;
      const bottom = base + t.end;
      if (bottom <= 0 || top >= totalMin) continue;
      seen.add(s.id);
      out.push({ shift: s, date, start: t.start, end: t.end, top, bottom, bus: String(s.defaultBus || '').trim() });
    }
    return out;
  }, [allShifts, win, days.length]);

  const byRoute = useMemo(() => {
    const map = new Map(routes.map((r) => [r, []]));
    for (const it of items) map.get(String(it.shift.route || '').trim())?.push(it);
    for (const [r, list] of map) map.set(r, withLanes(list));
    return map;
  }, [routes, items]);

  // ---- scrolling: days are added at the edges, the title follows the view
  const scrollRef = useRef(null);
  const pendingScroll = useRef(null); // { by } after adding a day on top, or { day } to jump
  const [jumpTick, setJumpTick] = useState(0);

  const goTo = (day) => {
    pendingScroll.current = { day };
    setWin({ start: addDays(day, -1), end: addDays(day, 1) });
    setVisibleDay(day);
    setJumpTick((t) => t + 1);
  };

  // Jump: show the day from just before its first shift (05:00 at the latest).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const p = pendingScroll.current;
    if (!el || !p) return;
    if (p.by) {
      el.scrollTop += p.by;
      pendingScroll.current = null;
      return;
    }
    if (p.day && !loading) {
      const dayStarts = items.filter((it) => it.date === p.day).map((it) => it.start);
      const from = Math.min(5 * 60, ...dayStarts) - 30;
      el.scrollTop = Math.max(0, (daysBetween(win.start, p.day) * DAY_MIN + from) * (HOUR_PX / 60));
      pendingScroll.current = null;
    }
  }, [win, loading, items, jumpTick]);

  // First open: today.
  useEffect(() => {
    pendingScroll.current = { day: todayIso };
    setJumpTick((t) => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || pendingScroll.current) return;
    // The day a quarter of the way down the view is the one in the title.
    const idx = Math.floor((el.scrollTop + el.clientHeight * 0.25) / DAY_PX);
    const day = addDays(win.start, Math.max(0, Math.min(days.length - 1, idx)));
    if (day !== visibleDay) setVisibleDay(day);

    if (el.scrollTop < EDGE_PX) {
      // Add the day before; drop the last one if the page is getting long.
      pendingScroll.current = { by: DAY_PX };
      setWin((w) => ({
        start: addDays(w.start, -1),
        end: daysBetween(w.start, w.end) + 2 > MAX_DAYS ? addDays(w.end, -1) : w.end,
      }));
    } else if (el.scrollTop + el.clientHeight > el.scrollHeight - EDGE_PX) {
      const tooLong = days.length + 1 > MAX_DAYS;
      if (tooLong) pendingScroll.current = { by: -DAY_PX };
      setWin((w) => ({ start: tooLong ? addDays(w.start, 1) : w.start, end: addDays(w.end, 1) }));
    }
  };

  // Red "now" line, moved every minute.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const now = new Date(nowMs);
  const nowTop =
    todayIso >= win.start && todayIso <= win.end
      ? (daysBetween(win.start, todayIso) * DAY_MIN + now.getHours() * 60 + now.getMinutes()) * (HOUR_PX / 60)
      : null;

  // ---- bus highlight
  const [selectedBus, setSelectedBus] = useState('');
  const busUse = useMemo(() => {
    if (!selectedBus) return [];
    return items.filter((it) => it.bus === selectedBus && it.date === visibleDay).sort((a, b) => a.top - b.top);
  }, [items, selectedBus, visibleDay]);

  // ---- picking up a column and moving it
  // drag: { route, from, target, dx, w, phase: 'press' | 'drag' | 'settle' | 'return' }
  const [drag, setDrag] = useState(null);
  const [instant, setInstant] = useState(false); // one frame without animation after a drop
  const dragRef = useRef(null);
  const settleTimer = useRef(null);

  useEffect(() => () => clearTimeout(settleTimer.current), []);
  useEffect(() => {
    if (!instant) return undefined;
    const id = requestAnimationFrame(() => setInstant(false));
    return () => cancelAnimationFrame(id);
  }, [instant]);

  const updateDrag = (next) => {
    dragRef.current = next;
    setDrag(next);
  };

  const onPointerDown = (e, route) => {
    if (e.button !== 0 || drag) return;
    const colEl = e.currentTarget.closest('.pday__column');
    const el = scrollRef.current;
    if (!colEl || !el) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const from = routes.indexOf(route);
    updateDrag({
      route,
      from,
      target: from,
      dx: 0,
      w: colEl.getBoundingClientRect().width,
      phase: 'press',
      startX: e.clientX,
      startScroll: el.scrollLeft,
    });
  };

  const onPointerMove = (e) => {
    const d = dragRef.current;
    const el = scrollRef.current;
    if (!d || !el || (d.phase !== 'press' && d.phase !== 'drag')) return;
    // Near the left/right edge: scroll the page along.
    const box = el.getBoundingClientRect();
    if (e.clientX > box.right - 48) el.scrollLeft += 16;
    else if (e.clientX < box.left + 89 + 48) el.scrollLeft -= 16;
    const dx = e.clientX - d.startX + (el.scrollLeft - d.startScroll);
    if (d.phase === 'press' && Math.abs(dx) < DRAG_START_PX) return;
    const target = Math.max(0, Math.min(routes.length - 1, Math.round(d.from + dx / d.w)));
    updateDrag({ ...d, dx, target, phase: 'drag' });
  };

  const finishDrag = (cancel) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.phase === 'press') {
      updateDrag(null);
      return;
    }
    if (d.phase !== 'drag') return;
    const target = cancel ? d.from : d.target;
    // Glide into the gap, then swap the order without animation.
    updateDrag({ ...d, target, dx: (target - d.from) * d.w, phase: cancel ? 'return' : 'settle' });
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      if (target !== d.from) {
        const next = routes.filter((r) => r !== d.route);
        next.splice(target, 0, d.route);
        commitOrder(next);
      }
      setInstant(true);
      updateDrag(null);
    }, SETTLE_MS);
  };

  // Arrow keys on the handle move a column one place (no mouse needed).
  const nudge = (route, dir) => {
    const i = routes.indexOf(route);
    const j = i + dir;
    if (j < 0 || j >= routes.length) return;
    const next = [...routes];
    [next[i], next[j]] = [next[j], next[i]];
    commitOrder(next);
  };

  const columnStyle = (route, i) => {
    if (!drag || drag.phase === 'press') return undefined;
    if (route === drag.route) return { transform: `translateX(${drag.dx}px)` };
    const { from, target, w } = drag;
    if (from < target && i > from && i <= target) return { transform: `translateX(${-w}px)` };
    if (from > target && i >= target && i < from) return { transform: `translateX(${w}px)` };
    return { transform: 'translateX(0)' };
  };

  const totalPx = days.length * DAY_PX;
  const lifted = drag && drag.phase !== 'press' ? drag.route : '';

  return (
    <div className={`pday${drag && drag.phase === 'drag' ? ' is-dragging' : ''}${instant ? ' is-instant' : ''}`}>
      <div className="pday__header">
        <div className="pday__left">
          <button type="button" className="pday__btn" onClick={() => goTo(todayIso)}>
            Today
          </button>
          <div className="pday__arrows">
            <button type="button" className="pday__icon" aria-label="Previous day" onClick={() => goTo(addDays(visibleDay, -1))}>
              <img src={chevronLeft} width="16" height="16" alt="" />
            </button>
            <button type="button" className="pday__icon" aria-label="Next day" onClick={() => goTo(addDays(visibleDay, 1))}>
              <img src={chevronRight} width="16" height="16" alt="" />
            </button>
          </div>
          <h1 className="pday__title">{dayLabel(visibleDay, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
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
          <span className="pday__muted">{dayLabel(visibleDay, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          {busUse.length ? (
            <span>
              {busUse.map((u, i) => {
                const prev = busUse[i - 1];
                const gap = prev ? u.top - prev.bottom : 0;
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

      <div className="pday__scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="pday__board">
          {/* time column */}
          <div className="pday__timecol">
            <div className="pday__corner">GMT</div>
            <div className="pday__times" style={{ height: totalPx }}>
              {days.map((d, di) =>
                Array.from({ length: 24 }, (_, h) => (
                  <div
                    key={`${d}-${h}`}
                    className={`pday__time${h === 0 ? ' pday__time--day' : ''}`}
                    style={{ top: di * DAY_PX + h * HOUR_PX }}
                  >
                    {h === 0 ? (
                      <>
                        <span>{dayLabel(d, { weekday: 'short', day: 'numeric' })}</span>
                        <span>00:00</span>
                      </>
                    ) : (
                      `${pad(h)}:00`
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* route columns */}
          {routes.map((route, i) => (
            <div
              key={route}
              className={`pday__column${lifted === route ? ' is-lifted' : ''}${drag?.phase === 'return' || drag?.phase === 'settle' ? ' is-settling' : ''}`}
              style={columnStyle(route, i)}
            >
              <div
                className="pday__colhead"
                onPointerDown={(e) => onPointerDown(e, route)}
                onPointerMove={onPointerMove}
                onPointerUp={() => finishDrag(false)}
                onPointerCancel={() => finishDrag(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') finishDrag(true);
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

              <div className="pday__colbody" style={{ height: totalPx, backgroundSize: `100% ${HOUR_PX}px` }}>
                {days.slice(1).map((d, di) => (
                  <div key={d} className="pday__midnight" style={{ top: (di + 1) * DAY_PX }} />
                ))}
                {nowTop != null ? <div className="pday__now" style={{ top: nowTop }} /> : null}
                {(byRoute.get(route) || []).map((it) => {
                  const s = it.shift;
                  const top = Math.max(0, it.top);
                  const bottom = Math.min(days.length * DAY_MIN, it.bottom);
                  const dim = selectedBus && it.bus !== selectedBus;
                  const hit = selectedBus && it.bus === selectedBus;
                  return (
                    <div
                      key={s.id}
                      className={`pday__card${dim ? ' is-dim' : ''}${hit ? ' is-hit' : ''}`}
                      style={{
                        top: (top / 60) * HOUR_PX,
                        height: Math.max(36, ((bottom - top) / 60) * HOUR_PX - 4),
                        left: `calc(6px + (100% - 12px) * ${it.lane / it.lanes})`,
                        width: `calc((100% - 12px) / ${it.lanes} - ${it.lanes > 1 ? 4 : 0}px)`,
                      }}
                    >
                      <div className="pday__card-name">
                        {String(s.route || '').replace(/-/g, '')} {typeLabel(s.shiftType)}
                      </div>
                      <div className="pday__card-time">
                        {hhmm(it.start)}–{hhmm(it.end % DAY_MIN)}
                        {it.end > DAY_MIN ? ' (+1)' : ''}
                      </div>
                      {it.bus ? (
                        <button
                          type="button"
                          className="pday__card-bus"
                          title="Show every shift this bus has"
                          onClick={() => setSelectedBus((b) => (b === it.bus ? '' : it.bus))}
                        >
                          {it.bus}
                        </button>
                      ) : (
                        <div className="pday__card-bus pday__card-bus--none">No bus</div>
                      )}
                      <StatusBadge shift={s} clock={clockByDay[`${ws}|${it.date}`]?.[s.token || s.id]} />
                      {s.driverName ? <div className="pday__card-driver">{s.driverName}</div> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
