import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from './i18n';
import { fetchDutyNow } from './data/backendApi';
import { DUTY_CHANGED_EVENT, formatDutyTime } from './dutyFormat';

// Header line: "Hnikarr is on duty · Yours starts in 4 days".
// The second part only shows for managers in DutyManagers. Hidden when
// nothing is set up or the lists can't be read. Clicking opens the duty page.

const REFRESH_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Whole calendar days from today to `iso` (Iceland = UTC).
function daysFromToday(iso) {
  const day = (ms) => Math.floor(ms / DAY_MS);
  return day(new Date(iso).getTime()) - day(Date.now());
}

export default function DutyInfoLine({ className = '' }) {
  const { t, locale } = useI18n();
  const [info, setInfo] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchDutyNow()
        .then((d) => alive && setInfo(d))
        .catch(() => alive && setInfo(null));
    load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener(DUTY_CHANGED_EVENT, load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(DUTY_CHANGED_EVENT, load);
    };
  }, []);

  if (!info?.showInfoLine || !info.onDuty) return null;

  let mine = '';
  const me = info.me;
  if (me?.onDutyNow) {
    mine = t('duty.info.youOnDuty', { when: formatDutyTime(info.onDuty.until, locale) });
  } else if (me?.nextStart) {
    const days = daysFromToday(me.nextStart);
    const time = formatDutyTime(me.nextStart, locale, { withDay: false });
    if (days <= 0) mine = t('duty.info.today', { time });
    else if (days === 1) mine = t('duty.info.tomorrow', { time });
    else mine = t('duty.info.inDays', { count: days });
  }

  return (
    <Link to="/duty" className={`dutyInfo ${className}`.trim()}>
      {me?.onDutyNow ? (
        <span>{mine}</span>
      ) : (
        <>
          <span>{t('duty.info.onDuty', { name: info.onDuty.name })}</span>
          {mine && (
            <>
              <span className="dutyInfo__sep" aria-hidden="true">
                ·
              </span>
              <span className="dutyInfo__mine">{mine}</span>
            </>
          )}
        </>
      )}
    </Link>
  );
}
