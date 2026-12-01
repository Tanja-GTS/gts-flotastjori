import type { BookingCard, BookingDetail, PickLists, SearchFilters } from './bokanirService';

// Made-up bookings for the "Bókanir" page while the booking database is not
// connected yet. The page marks them clearly ("Sýnigögn"). Dates move with
// today so the default view (today + 7 days) always has something in it.
// No real customer, driver or phone number is in here.

const DAY = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

function todayUtc(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const text = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
};

const CUSTOMERS = [
  { id: 1, nafn: 'Dæmi Travel' },
  { id: 2, nafn: 'Norðurljósaferðir (sýnishorn)' },
  { id: 3, nafn: 'Prufuskóli Reykjavíkur' },
  { id: 4, nafn: 'Sample Tours Ltd' },
  { id: 5, nafn: 'Íþróttafélagið Æfing' },
];
const DRIVERS = [
  { id: 11, nafn: 'Anna Prófsdóttir', simi: '555 0101' },
  { id: 12, nafn: 'Björn Dæmason', simi: '555 0102' },
  { id: 13, nafn: 'Marek Testowy', simi: '555 0103' },
];
const EXTERNAL = { nafn: 'Jón Ytri (sýnishorn)', simi: '555 0199' };
const GUIDES = [
  { id: 21, nafn: 'Sigrún Leiðsögn', simi: '555 0201' },
  { id: 22, nafn: 'Ólafur Fararstjóri', simi: '555 0202' },
];
const CARS = [
  { id: 31, nafn: 'AB-123' },
  { id: 32, nafn: 'CD-456' },
  { id: 33, nafn: 'EF-789' },
  { id: 34, nafn: 'GH-012' },
];

type Seed = {
  id: number;
  start: number; // days from today
  days: number;
  vid: number;
  hop: string;
  pax: string;
  bil: number | null;
  driver: number | null | 'ext';
  guide?: number;
  leiga?: boolean;
  afbokud?: boolean;
  confirmed?: boolean;
  skyrsla?: boolean;
  time?: string;
  place?: string;
  needs?: Array<'wc' | '4x4' | 'hjolastoll' | 'kerra'>;
  flight?: { arr?: string; lendir?: string; dep?: string; brottf?: string };
  annad?: string;
  stops?: string[];
};

const SEEDS: Seed[] = [
  { id: 90001, start: 0, days: 1, vid: 1, hop: 'Gullni hringurinn', pax: '24+2', bil: 31, driver: 11, guide: 21, confirmed: true, skyrsla: true, time: '08:30', place: 'Hótel Dæmi, Reykjavík', needs: ['wc'], stops: ['Þingvellir', 'Geysir', 'Gullfoss'] },
  { id: 90002, start: 0, days: 1, vid: 2, hop: 'Norðurljós', pax: '40', bil: 32, driver: 12, confirmed: false, time: '20:00', place: 'BSÍ' },
  { id: 90003, start: 0, days: 4, vid: 4, hop: 'Suðurströnd – 4 dagar', pax: '18', bil: 33, driver: 'ext', guide: 22, confirmed: true, time: '09:00', place: 'Keflavíkurflugvöllur', needs: ['wc', '4x4'], flight: { arr: 'FI 615', lendir: '06:35', dep: 'FI 614', brottf: '17:00' }, stops: ['Seljalandsfoss', 'Vík', 'Jökulsárlón', 'Skaftafell'], annad: 'Tour leader vill stoppa í bakaríi á Selfossi. (Sýnishorn.)' },
  { id: 90004, start: 1, days: 1, vid: 3, hop: 'Skólaferð 7. bekkur', pax: '52', bil: 34, driver: 13, confirmed: true, place: 'Prufuskóli, Laugavegi', needs: ['hjolastoll'] },
  { id: 90005, start: 1, days: 1, vid: 5, hop: 'Bikarleikur', pax: '30', bil: null, driver: null, time: '14:00', place: 'Íþróttahúsið' },
  { id: 90006, start: 2, days: 3, vid: 4, hop: 'Snæfellsnes', pax: '16', bil: 31, driver: 11, leiga: true, confirmed: true, time: '10:00', place: 'Hótel Dæmi, Reykjavík', needs: ['kerra'], stops: ['Arnarstapi', 'Djúpalónssandur', 'Kirkjufell'] },
  { id: 90007, start: 3, days: 1, vid: 1, hop: 'Bláa lónið', pax: '12', bil: 32, driver: 12, confirmed: false, skyrsla: true, time: '07:45', place: 'Harpa' },
  { id: 90008, start: 4, days: 1, vid: 2, hop: 'Norðurljós', pax: '38+1', bil: 33, driver: 13, confirmed: true, time: '21:00', place: 'BSÍ' },
  { id: 90009, start: 5, days: 1, vid: 3, hop: 'Vísindaferð', pax: '45', bil: 34, driver: 11, time: '13:15', place: 'Prufuskóli, Laugavegi', afbokud: true },
  { id: 90010, start: 6, days: 2, vid: 5, hop: 'Æfingabúðir á Laugarvatni', pax: '28', bil: 31, driver: 12, guide: 21, confirmed: true, time: '16:00', place: 'Íþróttahúsið', needs: ['kerra'] },
  { id: 90011, start: 7, days: 1, vid: 4, hop: 'Reykjanes', pax: '20', bil: 32, driver: 'ext', confirmed: false, place: 'Keflavíkurflugvöllur', flight: { arr: 'FI 455', lendir: '15:20' } },
  { id: 90012, start: 12, days: 1, vid: 1, hop: 'Gullni hringurinn', pax: '30', bil: 33, driver: null, time: '08:30', place: 'Hótel Dæmi, Reykjavík' },
  { id: 90013, start: -2, days: 1, vid: 2, hop: 'Norðurljós', pax: '41', bil: 34, driver: 13, confirmed: true, skyrsla: true, time: '20:30', place: 'BSÍ' },
];

function card(s: Seed): BookingCard {
  const start = todayUtc() + s.start * DAY;
  const end = start + (s.days - 1) * DAY;
  const d = s.driver === 'ext' ? EXTERNAL : DRIVERS.find((x) => x.id === s.driver);
  return {
    id: s.id,
    fra: text(start),
    til: text(end),
    fjoldiDaga: s.days,
    erMargadaga: s.days > 1,
    erLeiga: Boolean(s.leiga),
    afbokud: Boolean(s.afbokud),
    vidskiptavinur: CUSTOMERS.find((c) => c.id === s.vid)?.nafn || null,
    hopnafn: s.hop,
    pax: s.pax,
    bill: CARS.find((c) => c.id === s.bil)?.nafn || null,
    bilstjori: d?.nafn || null,
    bilstjoriTegund: d ? (s.driver === 'ext' ? 'Ytri' : 'GTS') : null,
    bilstjoriStadfestur: Boolean(s.confirmed),
    skyrsluhlekkur: Boolean(s.skyrsla),
    maetingKl: s.time || null,
    maetingastadur: s.place || null,
  };
}

export function demoSearch(f: SearchFilters): { bokanir: BookingCard[]; heildarfjoldi: number } {
  const fra = f.fra || f.til;
  const til = f.til || f.fra;
  const t0 = todayUtc();
  const hits = SEEDS.filter((s) => {
    const start = iso(t0 + s.start * DAY);
    const end = iso(t0 + (s.start + s.days - 1) * DAY);
    if (f.nr != null && s.id !== f.nr) return false;
    if (f.vidId != null && s.vid !== f.vidId) return false;
    if (f.bilstjoriId != null && s.driver !== f.bilstjoriId) return false;
    if (f.guideId != null && s.guide !== f.guideId) return false;
    if (f.bilId != null && s.bil !== f.bilId) return false;
    if (f.tegund === 'hopferd' && s.leiga) return false;
    if (f.tegund === 'leiga' && !s.leiga) return false;
    if (fra && til && !(start <= til && end >= fra)) return false;
    if (!f.afbokadar && s.afbokud) return false;
    return true;
  }).sort((a, b) => a.start - b.start || (a.time || '99').localeCompare(b.time || '99') || a.id - b.id);
  return { bokanir: hits.slice(f.skip, f.skip + 50).map(card), heildarfjoldi: hits.length };
}

export function demoBooking(id: number): BookingDetail | null {
  const s = SEEDS.find((x) => x.id === id);
  if (!s) return null;
  const d = s.driver === 'ext' ? EXTERNAL : DRIVERS.find((x) => x.id === s.driver);
  const g = GUIDES.find((x) => x.id === s.guide);
  const start = todayUtc() + s.start * DAY;
  const needs = new Set(s.needs || []);
  const stops = s.stops || [];
  return {
    ...card(s),
    deild: 'Reykjavík',
    bilstjoriSimi: d?.simi || null,
    leidsogumadur: g?.nafn || null,
    leidsogumadurSimi: g?.simi || null,
    tourLeader: s.vid === 4 ? 'Tour Leader (sýnishorn)' : null,
    tourLeaderSimi: s.vid === 4 ? '+44 7700 900000' : null,
    tengilidur: 'Tengiliður (sýnishorn)',
    tengilidurSimi: '555 0300',
    pantadAf: 'Pantað af (sýnishorn)',
    pantadAfSimi: null,
    flugKomu: s.flight?.arr || null,
    lendirKl: s.flight?.lendir || null,
    flugBrottfor: s.flight?.dep || null,
    brottforKl: s.flight?.brottf || null,
    wc: needs.has('wc'),
    fjorhjoladrif: needs.has('4x4'),
    hjolastoll: needs.has('hjolastoll'),
    kerra: needs.has('kerra'),
    annad: s.annad || null,
    dagar: Array.from({ length: s.days }, (_, i) => ({
      itineraryId: s.id * 10 + i,
      dagur: i + 1,
      dags: text(start + i * DAY),
      maetingKl: i === 0 ? s.time || null : '09:00',
      maetingastadur: i === 0 ? s.place || null : 'Gististaður',
      stadir: stops.length ? stops.slice(i, i + 2).join(', ') || stops[stops.length - 1] : null,
      lok: i === s.days - 1 ? '18:00' : '17:00',
      estKm: stops.length ? String(180 + i * 40) : null,
      estKlst: null,
      afthreying: i === 0 && stops.length ? 'Hádegisverður (sýnishorn)' : null,
    })),
  };
}

export function demoLists(): PickLists {
  const byName = (a: { nafn: string }, b: { nafn: string }) => a.nafn.localeCompare(b.nafn, 'is');
  return {
    vidskiptavinir: [...CUSTOMERS].sort(byName),
    bilstjorar: DRIVERS.map(({ id, nafn }) => ({ id, nafn })).sort(byName),
    leidsogumenn: GUIDES.map(({ id, nafn }) => ({ id, nafn })).sort(byName),
    bilar: [...CARS].sort(byName),
  };
}
