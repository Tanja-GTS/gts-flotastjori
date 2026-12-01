import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Drawer, Loader, SegmentedControl, Select, TextInput, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconMapPin } from '@tabler/icons-react';
import { useI18n } from './i18n';
import { fetchBooking, fetchBookingLists, fetchBookings } from './data/backendApi';
import './drivers.css';
import './bokanir.css';

// "Bókanir": read-only booking lookup for managers, like Bókunarleit in Access.
// Search list of cards; tapping one opens the details in a side drawer (the
// whole screen on a phone). The open booking is in the address (?bokun=123),
// so the phone's back gesture closes the drawer. Nothing can be changed here.
// Spec: Fleet_App_Bokanir_Spec.md.

const DAY_MS = 24 * 60 * 60 * 1000;
// Iceland is UTC all year.
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Opening view (decision D1): trips running today and the next 7 days.
function defaultFilters() {
  const today = Date.now();
  return {
    nr: '',
    vidId: null,
    bilstjoriId: null,
    guideId: null,
    bilId: null,
    tegund: 'allt',
    fra: isoDay(today),
    til: isoDay(today + 7 * DAY_MS),
  };
}

// "555 0101" -> "+3545550101" for the tel: link; foreign numbers stay as typed.
function telHref(phone) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/[^\d+]/g, '');
  if (!digits) return null;
  if (/^\d{7}$/.test(digits)) return `tel:+354${digits}`;
  if (digits.startsWith('00')) return `tel:+${digits.slice(2)}`;
  return `tel:${digits}`;
}

function Phone({ value }) {
  const href = telHref(value);
  if (!value) return null;
  return href ? (
    <a className="bokun__tel" href={href}>
      {value}
    </a>
  ) : (
    <span>{value}</span>
  );
}

// "1 bókun fannst" / "12 bókanir fundust". Icelandic takes the singular for
// 1, 21, 31 … but not 11.
function plural(t, lang, key, n) {
  const one = lang === 'is' ? n % 10 === 1 && n % 100 !== 11 : n === 1;
  return t(`${key}.${one ? 'one' : 'other'}`, { count: n });
}

function datesText(b) {
  if (!b.fra) return '';
  return b.til && b.til !== b.fra ? `${b.fra} – ${b.til}` : b.fra;
}

// ------------------------------------------------------------------ list card

function BookingCard({ b, onOpen }) {
  const { t, lang } = useI18n();
  return (
    <button type="button" className={`bokunCard${b.afbokud ? ' is-cancelled' : ''}`} onClick={() => onOpen(b.id)}>
      <div className="bokunCard__top">
        <span className="bokunCard__nr">{b.id}</span>
        <span className="bokunCard__customer">{b.vidskiptavinur || '–'}</span>
        {b.maetingKl && <span className="bokunCard__time">{b.maetingKl}</span>}
      </div>
      {b.hopnafn && <div className="bokunCard__group">{b.hopnafn}</div>}
      <div className="bokunCard__dates">
        {datesText(b)}
        {b.erMargadaga && b.fjoldiDaga ? ` · ${plural(t, lang, 'bookings.days', b.fjoldiDaga)}` : ''}
        {b.erLeiga && <span className="bokunTag">{t('bookings.rental')}</span>}
        {b.afbokud && <span className="bokunTag bokunTag--red">{t('bookings.cancelled')}</span>}
      </div>
      {b.maetingastadur && (
        <div className="bokunCard__place">
          <IconMapPin size={14} stroke={1.75} aria-hidden="true" />
          <span>{b.maetingastadur}</span>
        </div>
      )}
      <div className="bokunCard__bottom">
        <span className="bokunCard__crew">
          {b.bill && <strong>{b.bill}</strong>}
          {b.bill && ' · '}
          {b.bilstjori || <span className="bokunCard__muted">{t('bookings.noDriver')}</span>}
          {b.bilstjoriTegund === 'Ytri' && <span className="bokunCard__muted"> ({t('bookings.fields.external')})</span>}
        </span>
        <span className="bokunCard__marks">
          {b.bilstjori && (
            <span className={`bokunPill ${b.bilstjoriStadfestur ? 'bokunPill--ok' : 'bokunPill--wait'}`}>
              {b.bilstjoriStadfestur ? t('bookings.confirmed') : t('bookings.notConfirmed')}
            </span>
          )}
          {b.skyrsluhlekkur && <span className="bokunPill">{t('bookings.reportLink')}</span>}
          {b.pax && <span className="bokunCard__pax">Pax {b.pax}</span>}
        </span>
      </div>
    </button>
  );
}

// ------------------------------------------------------------------ drawer

function Field({ label, children, wide }) {
  if (children == null || children === '' || children === false) return null;
  return (
    <div className={`bokun__field${wide ? ' bokun__field--wide' : ''}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Section({ title, children }) {
  // Hide a section when none of its fields has a value.
  const items = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);
  const hasContent = items.some(
    (c) => c && c.props?.children != null && c.props.children !== '' && c.props.children !== false,
  );
  if (!hasContent) return null;
  return (
    <section className="bokun__section">
      <h3>{title}</h3>
      <dl className="bokun__fields">{children}</dl>
    </section>
  );
}

function Person({ name, phone }) {
  if (!name) return null;
  return (
    <>
      {name}
      {phone && (
        <>
          <br />
          <Phone value={phone} />
        </>
      )}
    </>
  );
}

function BookingDetail({ b }) {
  const { t, lang } = useI18n();
  const f = (k) => t(`bookings.fields.${k}`);
  const needs = [
    b.wc && f('wc'),
    b.fjorhjoladrif && f('fourByFour'),
    b.hjolastoll && f('wheelchair'),
    b.kerra && f('trailer'),
  ].filter(Boolean);

  return (
    <div className="bokun">
      <header className="bokun__head">
        <div className="bokun__customer">{b.vidskiptavinur || '–'}</div>
        <div className="bokun__dates">{datesText(b)}</div>
        <div className="bokun__tags">
          {b.afbokud && <span className="bokunTag bokunTag--red">{t('bookings.cancelled')}</span>}
          <span className="bokunTag">{b.erMargadaga ? t('bookings.multiDay') : t('bookings.dayTrip')}</span>
          <span className="bokunTag">{b.erLeiga ? t('bookings.rental') : t('bookings.groupTrip')}</span>
        </div>
      </header>

      <Section title={t('bookings.sections.trip')}>
        <Field label={f('group')} wide>
          {b.hopnafn}
        </Field>
        <Field label={f('pax')}>{b.pax}</Field>
        <Field label={f('branch')}>{b.deild}</Field>
        <Field label={f('days')}>{b.fjoldiDaga ? plural(t, lang, 'bookings.days', b.fjoldiDaga) : null}</Field>
      </Section>

      <Section title={t('bookings.sections.carDriver')}>
        <Field label={f('car')}>{b.bill}</Field>
        <Field label={f('driver')}>
          {b.bilstjori ? <Person name={b.bilstjori} phone={b.bilstjoriSimi} /> : t('bookings.noDriver')}
        </Field>
        <Field label={f('driverType')}>
          {b.bilstjoriTegund ? (b.bilstjoriTegund === 'Ytri' ? f('external') : f('gts')) : null}
        </Field>
        <Field label={f('driverConfirmed')}>{b.bilstjori ? (b.bilstjoriStadfestur ? f('yes') : f('no')) : null}</Field>
        <Field label={f('guide')}>
          {b.leidsogumadur ? <Person name={b.leidsogumadur} phone={b.leidsogumadurSimi} /> : null}
        </Field>
      </Section>

      {needs.length > 0 && (
        <section className="bokun__section">
          <h3>{t('bookings.sections.needs')}</h3>
          <div className="bokun__tags">
            {needs.map((n) => (
              <span key={n} className="bokunTag">
                {n}
              </span>
            ))}
          </div>
        </section>
      )}

      <Section title={t('bookings.sections.flights')}>
        <Field label={f('flightIn')}>{b.flugKomu}</Field>
        <Field label={f('lands')}>{b.lendirKl}</Field>
        <Field label={f('flightOut')}>{b.flugBrottfor}</Field>
        <Field label={f('departs')}>{b.brottforKl}</Field>
      </Section>

      <Section title={t('bookings.sections.contacts')}>
        <Field label={f('tourLeader')}>
          {b.tourLeader || b.tourLeaderSimi ? <Person name={b.tourLeader || '–'} phone={b.tourLeaderSimi} /> : null}
        </Field>
        <Field label={f('contact')}>
          {b.tengilidur ? <Person name={b.tengilidur} phone={b.tengilidurSimi} /> : null}
        </Field>
        <Field label={f('orderedBy')}>{b.pantadAf ? <Person name={b.pantadAf} phone={b.pantadAfSimi} /> : null}</Field>
      </Section>

      <section className="bokun__section">
        <h3>{t('bookings.sections.itinerary')}</h3>
        {b.dagar.length === 0 ? (
          <p className="bokun__muted">{t('bookings.noDays')}</p>
        ) : (
          b.dagar.map((d) => (
            <div key={d.itineraryId} className="bokun__day">
              <div className="bokun__dayHead">
                {d.dagur != null ? t('bookings.fields.day', { n: d.dagur }) : ''}
                {d.dags && <span className="bokun__muted"> · {d.dags}</span>}
              </div>
              <dl className="bokun__fields">
                <Field label={f('meet')}>{d.maetingKl}</Field>
                <Field label={f('end')}>{d.lok}</Field>
                <Field label={f('meetPlace')} wide>
                  {d.maetingastadur}
                </Field>
                <Field label={f('places')} wide>
                  {d.stadir}
                </Field>
                <Field label={f('estKm')}>{d.estKm}</Field>
                <Field label={f('activity')}>{d.afthreying}</Field>
              </dl>
            </div>
          ))
        )}
      </section>

      <section className="bokun__section">
        <h3>{t('bookings.sections.report')}</h3>
        <span className={`bokunPill${b.skyrsluhlekkur ? '' : ' bokunPill--muted'}`}>
          {b.skyrsluhlekkur ? t('bookings.report.link') : t('bookings.report.notSent')}
        </span>
        <p className="bokun__muted bokun__note">{t('bookings.report.hint')}</p>
      </section>

      {b.annad && (
        <section className="bokun__section">
          <h3>{t('bookings.sections.other')}</h3>
          <p className="bokun__notes">{b.annad}</p>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ page

export default function Bokanir() {
  const { t, lang } = useI18n();
  const isMobile = useMediaQuery('(max-width: 768px)');
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const openId = searchParams.get('bokun');

  // `filters` is what is typed in the boxes; `applied` is what the list shows.
  // The list only changes when Leita (or Enter) or Hreinsa is pressed.
  const [filters, setFilters] = useState(defaultFilters);
  const [applied, setApplied] = useState(filters);
  const [moreOpen, setMoreOpen] = useState(false);
  const [lists, setLists] = useState(null);

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const requestNo = useRef(0);

  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');

  useEffect(() => {
    fetchBookingLists()
      .then(setLists)
      .catch(() => setLists(null));
  }, []);

  // A booking number on its own finds that booking wherever it is.
  const query = useCallback(
    (skip) => {
      const nr = String(applied.nr || '').trim();
      if (nr) return { nr, skip };
      const { vidId, bilstjoriId, guideId, bilId, tegund, fra, til } = applied;
      return { vidId, bilstjoriId, guideId, bilId, tegund, fra, til, skip };
    },
    [applied],
  );

  // Run the search when the page opens and each time Leita / Hreinsa is pressed.
  useEffect(() => {
    const my = ++requestNo.current;
    setLoading(true);
    setError('');
    fetchBookings(query(0))
      .then((d) => {
        if (my !== requestNo.current) return;
        setRows(d.bokanir || []);
        setTotal(d.heildarfjoldi || 0);
        setDemo(Boolean(d.demo));
      })
      .catch((e) => {
        if (my !== requestNo.current) return;
        setRows([]);
        setTotal(0);
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => my === requestNo.current && setLoading(false));
  }, [query]);

  async function loadMore() {
    const my = requestNo.current;
    setLoadingMore(true);
    try {
      const d = await fetchBookings(query(rows.length));
      if (my === requestNo.current) setRows((r) => [...r, ...(d.bokanir || [])]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  }

  // Load the open booking.
  useEffect(() => {
    if (!openId) {
      setDetail(null);
      setDetailError('');
      return;
    }
    let alive = true;
    setDetail(null);
    setDetailError('');
    fetchBooking(openId)
      .then((d) => alive && setDetail(d.bokun))
      .catch((e) => alive && setDetailError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [openId]);

  function openBooking(id) {
    const next = new URLSearchParams(searchParams);
    next.set('bokun', String(id));
    setSearchParams(next, { state: { bokunOpenedHere: true } });
  }

  function closeBooking() {
    // Opened from the list: step back, so the phone's back button and the
    // close button do the same thing. Opened from a link: just drop it.
    if (location.state?.bokunOpenedHere) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.delete('bokun');
    setSearchParams(next, { replace: true });
  }

  const set = (key) => (value) =>
    setFilters((f) => ({
      ...f,
      [key]: value?.target ? value.target.value : value,
    }));
  // A new object each time, so pressing Leita twice searches twice (fresh data).
  const search = (e) => {
    e?.preventDefault();
    setApplied({ ...filters });
  };
  const clear = () => {
    const d = defaultFilters();
    setFilters(d);
    setApplied(d);
  };
  const options = (items) => (items || []).map((x) => ({ value: String(x.id), label: x.nafn }));
  const byNumber = Boolean(String(filters.nr || '').trim());
  const showMoreFilters = !isMobile || moreOpen;
  const inputSize = isMobile ? 'md' : 'sm';

  const pick = (key, label, items) => (
    <Select
      label={label}
      data={options(items)}
      value={filters[key]}
      onChange={set(key)}
      searchable
      clearable
      limit={80}
      placeholder={t('bookings.filters.any')}
      disabled={byNumber}
      nothingFoundMessage="–"
      size={inputSize}
      comboboxProps={{ withinPortal: true }}
    />
  );

  const foundText = plural(t, lang, 'bookings.found', total);

  return (
    <div className="driversPage bokanirPage">
      <div className="driversBreadcrumbs" aria-label={t('drivers.breadcrumbs.label')}>
        <Link to="/" className="driversBreadcrumbs__link">
          {t('drivers.breadcrumbs.home')}
        </Link>
        <span className="driversBreadcrumbs__sep">/</span>
        <span className="driversBreadcrumbs__current">{t('bookings.title')}</span>
      </div>

      <Title order={2} className="driversTitle">
        {t('bookings.title')}
      </Title>
      <p className="bokanir__hint">{t('bookings.readOnly')}</p>

      {demo && (
        <div className="bokanir__demo" role="note">
          {t('bookings.demo')}
        </div>
      )}

      <form className="bokanirSearch" onSubmit={search}>
        <div className="bokanirFilters">
          <TextInput
            className="bokanirFilters__date"
            type="date"
            label={t('bookings.filters.from')}
            value={filters.fra}
            onChange={set('fra')}
            disabled={byNumber}
            size={inputSize}
          />
          <TextInput
            className="bokanirFilters__date"
            type="date"
            label={t('bookings.filters.to')}
            value={filters.til}
            onChange={set('til')}
            disabled={byNumber}
            size={inputSize}
          />
          <div className="bokanirFilters__type">
            <div className="bokanirFilters__label">{t('bookings.filters.type')}</div>
            <SegmentedControl
              fullWidth
              value={filters.tegund}
              onChange={set('tegund')}
              disabled={byNumber}
              size={inputSize}
              data={['allt', 'hopferd', 'leiga'].map((v) => ({
                value: v,
                label: t(`bookings.type.${v}`),
              }))}
            />
          </div>
          <TextInput
            label={t('bookings.filters.number')}
            inputMode="numeric"
            value={filters.nr}
            onChange={(e) => set('nr')(e.target.value.replace(/\D/g, ''))}
            size={inputSize}
          />
          {showMoreFilters && (
            <>
              {pick('vidId', t('bookings.filters.customer'), lists?.vidskiptavinir)}
              {pick('bilstjoriId', t('bookings.filters.driver'), lists?.bilstjorar)}
              {pick('guideId', t('bookings.filters.guide'), lists?.leidsogumenn)}
              {pick('bilId', t('bookings.filters.car'), lists?.bilar)}
            </>
          )}
        </div>

        {isMobile && (
          <Button
            className="bokanirFilters__toggle"
            variant="subtle"
            size={inputSize}
            onClick={() => setMoreOpen((o) => !o)}
          >
            {moreOpen ? t('bookings.filters.fewer') : t('bookings.filters.more')}
          </Button>
        )}
        <div className="bokanirFilters__actions">
          <Button type="button" variant="default" size={inputSize} onClick={clear}>
            {t('bookings.filters.clear')}
          </Button>
          <Button type="submit" size={inputSize} loading={loading}>
            {t('bookings.filters.search')}
          </Button>
        </div>
      </form>
      {byNumber && <p className="bokanir__hint">{t('bookings.filters.numberHint')}</p>}

      {error && (
        <div role="alert" className="busesNotice busesNotice--error">
          {error}
        </div>
      )}

      {!error && (
        <p className="bokanir__count" aria-live="polite">
          {loading ? (
            <>
              <Loader size="xs" /> {t('bookings.loading')}
            </>
          ) : total === 0 ? (
            t('bookings.none')
          ) : (
            foundText
          )}
        </p>
      )}

      <div className="bokanirList">
        {rows.map((b) => (
          <BookingCard key={b.id} b={b} onOpen={openBooking} />
        ))}
      </div>

      {!loading && rows.length < total && (
        <div className="bokanirList__more">
          <Button variant="default" size={inputSize} onClick={loadMore} loading={loadingMore}>
            {t('bookings.more')}
          </Button>
        </div>
      )}

      <Drawer
        opened={Boolean(openId)}
        onClose={closeBooking}
        position="right"
        size={isMobile ? '100%' : 560}
        title={<span className="bokun__title">{t('bookings.bookingNo', { id: openId || '' })}</span>}
        closeButtonProps={{ 'aria-label': t('bookings.close'), size: 'lg' }}
        classNames={{
          content: 'bokunDrawer',
          header: 'bokunDrawer__header',
          body: 'bokunDrawer__body',
        }}
      >
        {detailError && (
          <div role="alert" className="busesNotice busesNotice--error">
            {detailError}
          </div>
        )}
        {!detail && !detailError && <Loader size="sm" />}
        {detail && <BookingDetail b={detail} />}
      </Drawer>
    </div>
  );
}
