import { Router, type NextFunction, type Request, type Response } from 'express';
import { optionalEnv } from '../utils/env';
import { isHttpError } from '../utils/httpError';
import {
  getBooking,
  getPickLists,
  searchBookings,
  setupStatus,
  type SearchFilters,
  type Tegund,
} from '../services/bokanirService';

// "Bókanir" page: read-only booking lookup. GET only; there is no way to
// change a booking from this app (bookings are changed in Access).

export const bokanirRouter = Router();

function authOn(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(optionalEnv('AUTH_ENABLED', '').trim().toLowerCase());
}

// Bookings hold customers' names and phone numbers. Everyone signed in with a
// GTS account may see them (decision D7), nobody else. /api already checks the
// Microsoft sign-in when AUTH_ENABLED=true; this makes sure the page can never
// be reached without it on the live server, even if that switch is turned off.
function requireSignedIn(_req: Request, res: Response, next: NextFunction) {
  if (authOn()) {
    if (!res.locals.user) return res.status(401).json({ ok: false, error: 'Skráðu þig inn.' });
  } else if (optionalEnv('NODE_ENV', '').trim().toLowerCase() === 'production') {
    return res.status(403).json({ ok: false, error: 'Innskráning er ekki virk á þjóninum, svo bókanir eru ekki sýndar.' });
  }
  // Live booking data: never keep a copy in the browser or along the way.
  res.set('Cache-Control', 'no-store');
  return next();
}

bokanirRouter.use(requireSignedIn);

function sendError(res: Response, err: unknown) {
  if (isHttpError(err)) {
    res.status(err.status).json({ ok: false, error: err.message, code: err.code, details: err.details });
    return;
  }
  // eslint-disable-next-line no-console
  console.error('[bokanir]', err);
  res.status(500).json({ ok: false, error: 'Eitthvað fór úrskeiðis.' });
}

function intParam(v: unknown): number | null {
  const s = String(v ?? '').trim();
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number(s);
}

function dateParam(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? null : s;
}

// GET /api/bokanir?nr=&vidId=&bilstjoriId=&guideId=&bilId=&tegund=&fra=&til=&afbokadar=&skip=
bokanirRouter.get('/', async (req: Request, res: Response) => {
  const q = req.query;
  const tegundRaw = String(q.tegund || 'allt').trim();
  const tegund: Tegund = tegundRaw === 'hopferd' || tegundRaw === 'leiga' ? tegundRaw : 'allt';
  const filters: SearchFilters = {
    nr: intParam(q.nr),
    vidId: intParam(q.vidId),
    bilstjoriId: intParam(q.bilstjoriId),
    guideId: intParam(q.guideId),
    bilId: intParam(q.bilId),
    tegund,
    fra: dateParam(q.fra),
    til: dateParam(q.til),
    afbokadar: ['1', 'true'].includes(String(q.afbokadar || '').trim()),
    skip: Math.min(intParam(q.skip) ?? 0, 100_000),
  };
  if (filters.fra && filters.til && filters.fra > filters.til) {
    res.status(400).json({ ok: false, error: '„Frá“ má ekki vera á eftir „Til“.' });
    return;
  }
  try {
    const r = await searchBookings(filters);
    res.json({ ok: true, demo: r.demo, bokanir: r.bokanir, heildarfjoldi: r.heildarfjoldi, skip: filters.skip });
  } catch (e) {
    sendError(res, e);
  }
});

// GET /api/bokanir/listar - names for the filter pick lists.
bokanirRouter.get('/listar', async (_req: Request, res: Response) => {
  try {
    const r = await getPickLists();
    res.json({ ok: true, demo: r.demo, ...r.listar });
  } catch (e) {
    sendError(res, e);
  }
});

// GET /api/bokanir/stada - setup check: connected? read-only? (no booking data)
bokanirRouter.get('/stada', async (_req: Request, res: Response) => {
  try {
    res.json({ ok: true, ...(await setupStatus()) });
  } catch (e) {
    sendError(res, e);
  }
});

// GET /api/bokanir/:id - one booking with its days.
bokanirRouter.get('/:id', async (req: Request, res: Response) => {
  const id = intParam(req.params.id);
  if (id == null) {
    res.status(404).json({ ok: false, error: 'Bókun fannst ekki.' });
    return;
  }
  try {
    const r = await getBooking(id);
    if (!r.bokun) {
      res.status(404).json({ ok: false, error: 'Bókun fannst ekki.' });
      return;
    }
    res.json({ ok: true, demo: r.demo, bokun: r.bokun });
  } catch (e) {
    sendError(res, e);
  }
});
