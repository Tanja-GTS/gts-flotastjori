import sql from 'mssql';
import { optionalEnv } from '../utils/env';
import { HttpError } from '../utils/httpError';
import { demoBooking, demoLists, demoSearch } from './bokanirDemo';

// Read-only booking lookup ("Bókanir" page). Reads the booking database
// (Azure SQL, the one the Access system uses) through its own login that can
// only SELECT from two views and a few name columns. Nothing is ever written.
// Spec: Fleet_App_Bokanir_Spec.md (1 Dec 2026). SQL setup: backend/sql/bokanir_floti.sql.
//
// Without BOKANIR_SQL_USER + BOKANIR_SQL_PASSWORD the page shows made-up
// bookings (marked "Sýnigögn" on the page) so the screens can be looked at
// before the database is connected.

export const PAGE_SIZE = 50;

export type Tegund = 'allt' | 'hopferd' | 'leiga';

export type SearchFilters = {
  nr: number | null;
  vidId: number | null;
  bilstjoriId: number | null;
  guideId: number | null;
  bilId: number | null;
  tegund: Tegund;
  fra: string | null; // yyyy-mm-dd
  til: string | null; // yyyy-mm-dd
  afbokadar: boolean;
  skip: number;
};

export type BookingCard = {
  id: number;
  fra: string | null; // dd.mm.yyyy
  til: string | null;
  fjoldiDaga: number | null;
  erMargadaga: boolean;
  erLeiga: boolean;
  afbokud: boolean;
  vidskiptavinur: string | null;
  hopnafn: string | null;
  pax: string | null;
  bill: string | null;
  bilstjori: string | null;
  bilstjoriTegund: 'GTS' | 'Ytri' | null;
  bilstjoriStadfestur: boolean;
  skyrsluhlekkur: boolean;
  maetingKl: string | null;
  maetingastadur: string | null;
};

export type BookingDay = {
  itineraryId: number;
  dagur: number | null;
  dags: string | null;
  maetingKl: string | null;
  maetingastadur: string | null;
  stadir: string | null;
  lok: string | null;
  estKm: string | null;
  estKlst: string | null;
  afthreying: string | null;
};

export type BookingDetail = BookingCard & {
  deild: string | null;
  bilstjoriSimi: string | null;
  leidsogumadur: string | null;
  leidsogumadurSimi: string | null;
  tourLeader: string | null;
  tourLeaderSimi: string | null;
  tengilidur: string | null;
  tengilidurSimi: string | null;
  pantadAf: string | null;
  pantadAfSimi: string | null;
  flugKomu: string | null;
  lendirKl: string | null;
  flugBrottfor: string | null;
  brottforKl: string | null;
  wc: boolean;
  fjorhjoladrif: boolean;
  hjolastoll: boolean;
  kerra: boolean;
  annad: string | null;
  dagar: BookingDay[];
};

export type PickItem = { id: number; nafn: string };
export type PickLists = { vidskiptavinir: PickItem[]; bilstjorar: PickItem[]; leidsogumenn: PickItem[]; bilar: PickItem[] };

// ---------------------------------------------------------------- connection

export function sqlConfigured(): boolean {
  return Boolean(optionalEnv('BOKANIR_SQL_USER', '').trim() && optionalEnv('BOKANIR_SQL_PASSWORD', ''));
}

function sqlConfig(): sql.config {
  return {
    server: optionalEnv('BOKANIR_SQL_SERVER', 'gts00bokanir.database.windows.net').trim(),
    database: optionalEnv('BOKANIR_SQL_DATABASE', 'Bokanir-08-26').trim(),
    user: optionalEnv('BOKANIR_SQL_USER', '').trim(),
    password: optionalEnv('BOKANIR_SQL_PASSWORD', ''),
    // Azure SQL needs encryption. The database may be asleep (serverless) and
    // take a while to wake up, so allow a generous first connection.
    options: { encrypt: true, trustServerCertificate: false, readOnlyIntent: true, useUTC: true },
    connectionTimeout: 45_000,
    requestTimeout: 30_000,
    pool: { max: 5, min: 0, idleTimeoutMillis: 60_000 },
  };
}

let poolPromise: Promise<sql.ConnectionPool> | null = null;

async function getPool(): Promise<sql.ConnectionPool> {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(sqlConfig());
    pool.on('error', (err) => {
      // eslint-disable-next-line no-console
      console.error('[bokanir] SQL pool error:', err);
      poolPromise = null;
    });
    poolPromise = pool.connect().catch((err) => {
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

// Turn database errors into plain Icelandic. The firewall error names the
// address that was turned away, which is exactly what has to be added in Azure.
export function friendlySqlError(err: unknown): HttpError {
  const raw = err instanceof Error ? err.message : String(err);
  // eslint-disable-next-line no-console
  console.error('[bokanir] SQL error:', raw);
  const ip = raw.match(/Client with IP address '([0-9a-fA-F.:]+)' is not allowed/i)?.[1];
  if (ip) {
    return new HttpError(
      503,
      `Eldveggurinn í Azure hleypir ekki inn netfanginu ${ip}. Bættu því við: SQL server → Security → Networking → Firewall rules.`,
      { code: 'firewall', details: { ip } }
    );
  }
  if (/Login failed/i.test(raw)) {
    return new HttpError(503, 'Innskráning í bókunarkerfið mistókst. Athugaðu notandanafn og lykilorð í stillingum Render.', {
      code: 'login',
    });
  }
  if (/permission was denied|Invalid object name|Invalid column name/i.test(raw)) {
    return new HttpError(503, `Bókunarkerfið hafnaði fyrirspurninni: ${raw.slice(0, 200)}`, { code: 'schema' });
  }
  if (/timeout|ETIMEOUT|ESOCKET|ECONNRESET/i.test(raw)) {
    return new HttpError(503, 'Bókunarkerfið svaraði ekki í tæka tíð. Reyndu aftur eftir smá stund.', { code: 'timeout' });
  }
  return new HttpError(503, 'Næ ekki sambandi við bókunarkerfið.', { code: 'sql' });
}

// ---------------------------------------------------------------- formatting

const pad = (n: number) => String(n).padStart(2, '0');

// Dates come back as JS Dates at UTC midnight (useUTC). Show dd.mm.yyyy and
// hide the "empty" dates Access leaves behind (1899-12-30 / 1900-01-01).
function dateText(v: unknown): string | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() <= 1900) return typeof v === 'string' && v.trim() ? v.trim() : null;
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

// "hh:mm" from a varchar(5) the views already made, or from a datetime.
// 00:00 means "no time" in this data (spec 5.7), so it is hidden.
function timeText(v: unknown): string | null {
  if (v == null || v === '') return null;
  let s: string;
  if (v instanceof Date) s = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  else s = String(v).trim();
  if (!s || s === '00:00' || s === '00:00:00') return null;
  return s.length > 5 && /^\d\d:\d\d/.test(s) ? s.slice(0, 5) : s;
}

function text(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function numText(v: unknown): string | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n === 0 ? null : String(Math.round(n * 10) / 10);
  return text(v);
}

const bool = (v: unknown) => v === true || v === 1 || v === '1';

function toCard(r: Record<string, unknown>): BookingCard {
  const bilstjori = text(r.Bilstjori);
  return {
    id: Number(r.BookingID),
    fra: dateText(r.Fra),
    til: dateText(r.Til),
    fjoldiDaga: r.FjoldiDaga == null ? null : Number(r.FjoldiDaga),
    erMargadaga: bool(r.ErMargadaga),
    erLeiga: bool(r.ErLeiga),
    afbokud: bool(r.Afbokad),
    vidskiptavinur: text(r.Vidskiptavinur),
    hopnafn: text(r.Hopnafn),
    pax: text(r.Pax),
    bill: text(r.Bilnr),
    bilstjori,
    bilstjoriTegund: bilstjori ? (bool(r.ErYtriBilstjori) ? 'Ytri' : 'GTS') : null,
    bilstjoriStadfestur: bool(r.BilstjoriStadfest),
    skyrsluhlekkur: bool(r.SkyrslaHlekkur),
    maetingKl: timeText(r.MaetingKlDagur1),
    maetingastadur: text(r.MaetingastadurDagur1),
  };
}

function toDetail(r: Record<string, unknown>, days: Array<Record<string, unknown>>): BookingDetail {
  return {
    ...toCard(r),
    deild: text(r.Deild),
    bilstjoriSimi: text(r.BilstjoriSimi),
    leidsogumadur: text(r.Leidsogumadur),
    leidsogumadurSimi: text(r.LeidsogumadurSimi),
    tourLeader: text(r.TourLeader),
    tourLeaderSimi: text(r.TourLeaderSimi),
    tengilidur: text(r.Tengilidur),
    tengilidurSimi: text(r.TengilidurSimi),
    pantadAf: text(r.PantadAf),
    pantadAfSimi: text(r.PantadAfSimi),
    flugKomu: text(r.FlugArr),
    lendirKl: timeText(r.Lenda),
    flugBrottfor: text(r.FlugDep),
    brottforKl: timeText(r.Brottf),
    wc: bool(r.WC),
    fjorhjoladrif: bool(r.Fjorhjoladrif),
    hjolastoll: bool(r.Hjolastoll),
    kerra: bool(r.Kerra),
    annad: text(r.Annad),
    dagar: days.map((d) => ({
      itineraryId: Number(d.ItineraryID),
      dagur: d.Dagur == null ? null : Number(d.Dagur),
      dags: dateText(d.Dags),
      maetingKl: timeText(d.MaetingKl),
      maetingastadur: text(d.Maetingastadur),
      stadir: text(d.Stadir),
      lok: timeText(d.Lok),
      estKm: numText(d.EstKm),
      estKlst: numText(d.EstKlst),
      afthreying: text(d.Afthreying),
    })),
  };
}

// ---------------------------------------------------------------- queries

// Only the columns the list needs. Every value the user typed goes in as a
// parameter; nothing is ever pasted into the SQL text.
const CARD_COLUMNS = `BookingID, Fra, Til, FjoldiDaga, ErMargadaga, ErLeiga, Afbokad, Vidskiptavinur, Hopnafn, Pax,
  Bilnr, Bilstjori, ErYtriBilstjori, BilstjoriStadfest, SkyrslaHlekkur, MaetingKlDagur1, MaetingastadurDagur1`;

export async function searchBookings(f: SearchFilters): Promise<{ demo: boolean; bokanir: BookingCard[]; heildarfjoldi: number }> {
  if (!sqlConfigured()) return { demo: true, ...demoSearch(f) };

  // A single date means "trips running that day" (decision D2).
  const fra = f.fra || f.til;
  const til = f.til || f.fra;

  const where: string[] = [];
  const pool = await getPool().catch((e) => {
    throw friendlySqlError(e);
  });
  const req = pool.request();
  if (f.nr != null) {
    where.push('BookingID = @nr');
    req.input('nr', sql.Int, f.nr);
  }
  if (f.vidId != null) {
    where.push('VidID = @vidId');
    req.input('vidId', sql.Int, f.vidId);
  }
  if (f.bilstjoriId != null) {
    where.push('BilstjoriID = @bilstjoriId AND ErYtriBilstjori = 0');
    req.input('bilstjoriId', sql.Int, f.bilstjoriId);
  }
  if (f.guideId != null) {
    where.push('GuideID = @guideId');
    req.input('guideId', sql.Int, f.guideId);
  }
  if (f.bilId != null) {
    where.push('BilID = @bilId');
    req.input('bilId', sql.Int, f.bilId);
  }
  if (f.tegund === 'hopferd') where.push('ErLeiga = 0');
  if (f.tegund === 'leiga') where.push('ErLeiga = 1');
  if (fra && til) {
    // Runs on any day in the period (spec 5.2).
    where.push('Fra <= @til AND Til >= @fra');
    req.input('fra', sql.Date, new Date(`${fra}T00:00:00Z`));
    req.input('til', sql.Date, new Date(`${til}T00:00:00Z`));
  }
  if (!f.afbokadar) where.push('Afbokad = 0');
  req.input('skip', sql.Int, f.skip);
  req.input('take', sql.Int, PAGE_SIZE);

  // Sorted by start date, then day 1 meeting time (bookings without a time last).
  const query = `
    SELECT ${CARD_COLUMNS}, COUNT(*) OVER () AS Heildarfjoldi
    FROM dbo.vw_Floti_Bokanir
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY Fra,
      CASE WHEN MaetingKlDagur1 IS NULL OR MaetingKlDagur1 = '00:00' THEN 1 ELSE 0 END,
      MaetingKlDagur1, BookingID
    OFFSET @skip ROWS FETCH NEXT @take ROWS ONLY;`;

  try {
    const result = await req.query(query);
    const rows = result.recordset as Array<Record<string, unknown>>;
    return {
      demo: false,
      bokanir: rows.map(toCard),
      heildarfjoldi: rows.length ? Number(rows[0].Heildarfjoldi) : 0,
    };
  } catch (e) {
    throw friendlySqlError(e);
  }
}

export async function getBooking(id: number): Promise<{ demo: boolean; bokun: BookingDetail | null }> {
  if (!sqlConfigured()) return { demo: true, bokun: demoBooking(id) };
  try {
    const pool = await getPool();
    // Two questions in one round trip: the booking, then its days.
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query(`
        SELECT * FROM dbo.vw_Floti_Bokanir WHERE BookingID = @id;
        SELECT * FROM dbo.vw_Floti_Dagar WHERE BookingID = @id ORDER BY Dagur, ItineraryID;`);
    const sets = result.recordsets as unknown as Array<Array<Record<string, unknown>>>;
    const row = sets[0]?.[0];
    return { demo: false, bokun: row ? toDetail(row, sets[1] || []) : null };
  } catch (e) {
    throw friendlySqlError(e);
  }
}

// Filter lists change rarely: keep them for an hour.
const LISTS_TTL_MS = 60 * 60 * 1000;
let listsCache: { at: number; value: PickLists } | null = null;

export async function getPickLists(): Promise<{ demo: boolean; listar: PickLists }> {
  if (!sqlConfigured()) return { demo: true, listar: demoLists() };
  if (listsCache && Date.now() - listsCache.at < LISTS_TTL_MS) return { demo: false, listar: listsCache.value };
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT VidID AS id, Nafn AS nafn FROM dbo.Vidskiptav
        WHERE NULLIF(LTRIM(RTRIM(Nafn)), '') IS NOT NULL ORDER BY Nafn;
      SELECT PersonID AS id, Nafn AS nafn FROM dbo.DriverGuide
        WHERE ErBilstjori = 1 AND NULLIF(LTRIM(RTRIM(Nafn)), '') IS NOT NULL AND Nafn <> N'Enginn bílstjóri' ORDER BY Nafn;
      SELECT PersonID AS id, Nafn AS nafn FROM dbo.DriverGuide
        WHERE ErLeidsogumadur = 1 AND NULLIF(LTRIM(RTRIM(Nafn)), '') IS NOT NULL ORDER BY Nafn;
      SELECT BilID AS id, Plate AS nafn FROM dbo.Bifreiðalisti
        WHERE NULLIF(LTRIM(RTRIM(Plate)), '') IS NOT NULL ORDER BY Plate;`);
    const sets = result.recordsets as unknown as Array<Array<{ id: unknown; nafn: unknown }>>;
    const clean = (rows: Array<{ id: unknown; nafn: unknown }> = []) =>
      rows.map((r) => ({ id: Number(r.id), nafn: String(r.nafn).trim() })).filter((r) => Number.isFinite(r.id));
    const value: PickLists = {
      vidskiptavinir: clean(sets[0]),
      bilstjorar: clean(sets[1]),
      leidsogumenn: clean(sets[2]),
      bilar: clean(sets[3]),
    };
    listsCache = { at: Date.now(), value };
    return { demo: false, listar: value };
  } catch (e) {
    throw friendlySqlError(e);
  }
}

// Setup check (read only): can we connect, and is the login really read-only?
// HAS_PERMS_BY_NAME only asks the database what the login may do; it changes nothing.
export async function setupStatus() {
  const base = {
    configured: sqlConfigured(),
    server: sqlConfig().server,
    database: sqlConfig().database,
    user: sqlConfig().user || null,
  };
  if (!base.configured) return { ...base, demo: true, connected: false };
  try {
    const pool = await getPool();
    const r = await pool.request().query(`
      SELECT
        USER_NAME() AS dbUser,
        HAS_PERMS_BY_NAME('dbo.vw_Floti_Bokanir', 'OBJECT', 'SELECT') AS lesaBokanir,
        HAS_PERMS_BY_NAME('dbo.vw_Floti_Dagar', 'OBJECT', 'SELECT') AS lesaDaga,
        HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'SELECT') AS lesaToflu,
        HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'UPDATE') AS breyta,
        HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'INSERT') AS baetaVid,
        HAS_PERMS_BY_NAME('dbo.Bokanir', 'OBJECT', 'DELETE') AS eyda,
        IS_ROLEMEMBER('db_datareader') AS datareader,
        IS_ROLEMEMBER('db_datawriter') AS datawriter,
        (SELECT COUNT(*) FROM dbo.vw_Floti_Bokanir) AS fjoldiBokana;`);
    const row = r.recordset[0] as Record<string, unknown>;
    const yes = (k: string) => Number(row[k]) === 1;
    const readOnly = !yes('lesaToflu') && !yes('breyta') && !yes('baetaVid') && !yes('eyda') && !yes('datareader') && !yes('datawriter');
    return {
      ...base,
      demo: false,
      connected: true,
      dbUser: row.dbUser,
      canReadViews: yes('lesaBokanir') && yes('lesaDaga'),
      readOnly,
      rights: {
        readBookingsTable: yes('lesaToflu'),
        update: yes('breyta'),
        insert: yes('baetaVid'),
        delete: yes('eyda'),
        dbDatareader: yes('datareader'),
        dbDatawriter: yes('datawriter'),
      },
      bookingsInView: Number(row.fjoldiBokana),
    };
  } catch (e) {
    const err = friendlySqlError(e);
    return { ...base, demo: false, connected: false, error: err.message, code: err.code, details: err.details };
  }
}
