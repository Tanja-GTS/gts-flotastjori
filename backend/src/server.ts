import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';

// Always try to load backend/.env, even if the process is started from the repo root.
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
// Fallback to default behavior (process.cwd()/.env) without overriding existing vars.
dotenv.config();
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { apiRouter } from './routes';
import { entraAuth } from './middleware/entraAuth';
import { maintenanceGate } from './middleware/maintenance';
import { confirmRouter } from './routes/confirm';
import { reloadShiftCache, warmShiftCache } from './controllers/shiftsController';
import { startMissedClockInAlerts } from './services/missedClockInService';

const app = express();

const appOrigin = (process.env.APP_ORIGIN || '').trim();
app.use(
  cors({
    origin: appOrigin.length ? [appOrigin] : true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(compression());
// Before everything else that serves the app: MAINTENANCE_MODE=true shows the
// maintenance page to everyone without the bypass cookie.
app.use(maintenanceGate());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use('/api', entraAuth(), apiRouter);

// Email confirmation pages (lightweight HTML; avoids requiring the full React app)
app.use('/confirm', confirmRouter);

type DistPick = { distPath: string; distLocation: 'backend/dist' | 'repo/dist' | 'cwd/dist' | 'parent/dist' };

function pickDist(): DistPick | null {
  const candidates: Array<DistPick> = [
    { distLocation: 'backend/dist', distPath: path.resolve(__dirname, '..', 'dist') },
    { distLocation: 'repo/dist', distPath: path.resolve(__dirname, '..', '..', 'dist') },
    { distLocation: 'cwd/dist', distPath: path.resolve(process.cwd(), 'dist') },
    { distLocation: 'parent/dist', distPath: path.resolve(process.cwd(), '..', 'dist') },
  ];

  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c.distPath, 'index.html'))) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

app.get('/health', (_req, res) => {
  const serveFrontendEnv = String(process.env.SERVE_FRONTEND || '').trim().toLowerCase();
  const isRender = Boolean(process.env.RENDER) || Boolean(process.env.RENDER_EXTERNAL_URL) || Boolean(process.env.RENDER_SERVICE_ID);
  const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const serveFrontend = serveFrontendEnv === 'true' || ((isRender || isProd) && serveFrontendEnv !== 'false');

  const authEnabledRaw = String(process.env.AUTH_ENABLED || '').trim().toLowerCase();
  const authEnabled = authEnabledRaw === '1' || authEnabledRaw === 'true' || authEnabledRaw === 'yes' || authEnabledRaw === 'on';

  const defaultBusLookupId = String(process.env.DEFAULT_BUS_LOOKUP_ID || '').trim() || null;

  // Render commonly exposes a git commit SHA in env; fall back to empty.
  const gitCommit =
    String(process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || process.env.COMMIT_SHA || '').trim() || null;

  const pickedDist = pickDist();
  const distFound = Boolean(pickedDist);

  res.json({
    ok: true,
    service: 'fleet-scheduler-backend',
    gitCommit,
    render: isRender,
    nodeEnv: String(process.env.NODE_ENV || ''),
    authEnabled,
    serveFrontend,
    distFound,
    distLocation: pickedDist?.distLocation || null,
    defaultBusLookupId,
  });
});

// Optional: serve the built frontend from this same server.
// This makes production deployment simpler (single origin for frontend + /api).
const serveFrontendEnv = String(process.env.SERVE_FRONTEND || '').trim().toLowerCase();
const isRender = Boolean(process.env.RENDER) || Boolean(process.env.RENDER_EXTERNAL_URL) || Boolean(process.env.RENDER_SERVICE_ID);
const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
const serveFrontend = serveFrontendEnv === 'true' || ((isRender || isProd) && serveFrontendEnv !== 'false');

process.on('unhandledRejection', (err) => {
  // eslint-disable-next-line no-console
  console.error('Unhandled promise rejection:', err);
});

process.on('uncaughtException', (err) => {
  // eslint-disable-next-line no-console
  console.error('Uncaught exception:', err);
});

function pickDistPath(): string | null {
  return pickDist()?.distPath ?? null;
}

if (serveFrontend) {
  const distPath = pickDistPath();
  if (distPath) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    // eslint-disable-next-line no-console
    console.warn('SERVE_FRONTEND enabled, but no dist/index.html found');
  }
}

const portRaw = String(process.env.PORT || '').trim();
const port = Number.parseInt(portRaw, 10) || 4000;
const host = String(process.env.HOST || '').trim() || '0.0.0.0';

// eslint-disable-next-line no-console
console.log(`Starting backend (render=${isRender}, prod=${isProd}, serveFrontend=${serveFrontend})`);
// eslint-disable-next-line no-console
console.log(`Binding HTTP server on ${host}:${port} (PORT=${portRaw || '<unset>'})`);

const server = app.listen(port, host, () => {
  // eslint-disable-next-line no-console
  console.log(`Backend listening on http://${host}:${port}`);
  // eslint-disable-next-line no-console
  if (serveFrontend) console.log('Serving frontend (dist auto-detected)');

  // Missed clock-in emails to the manager on duty (off unless DUTY_ALERTS_ENABLED=true).
  startMissedClockInAlerts();

  // Have the schedules ready before anyone opens them:
  //  - right after every start (each publish starts with nothing ready), and
  //  - every morning at WARMUP_DAILY_AT (default 04:30, Iceland = UTC), after
  //    the 04:00 Tímon sync job, which runs separately and cannot tell this
  //    server that assignments changed.
  // Only WARMUP_WORKSPACES (default: south), this month and next.
  // Turn off with STARTUP_WARMUP=false.
  const warmupEnabled = !['false', '0', 'no', 'off'].includes(
    String(process.env.STARTUP_WARMUP ?? 'true').trim().toLowerCase()
  );
  if (warmupEnabled) {
    const workspacesRaw = (process.env.WARMUP_WORKSPACES || 'south').trim();
    const workspaces = workspacesRaw.split(',').map((s) => s.trim()).filter(Boolean);

    const warmPairs = () => {
      const now = new Date();
      const months = [0, 1].map((offset) => {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      });
      return workspaces.flatMap((ws) => months.map((m) => ({ ws, m })));
    };

    // One at a time with a pause between, so Microsoft is never flooded.
    // Shared lists (patterns, buses, drivers) are only fetched once even if a
    // user opens a schedule at the same moment.
    const runWarmup = async (label: string, load: (ws: string, m: string) => Promise<void>) => {
      const pairs = warmPairs();
      // eslint-disable-next-line no-console
      console.log(`[${label}] preparing ${pairs.length} schedule(s)...`);
      let ok = 0;
      for (const { ws, m } of pairs) {
        const t0 = Date.now();
        try {
          await load(ws, m);
          // eslint-disable-next-line no-console
          console.log(`[${label}] ready: ${ws} ${m} (${Date.now() - t0}ms)`);
          ok += 1;
        } catch (err) {
          // eslint-disable-next-line no-console
          console.warn(`[${label}] failed: ${ws} ${m} — ${err instanceof Error ? err.message : String(err)}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      }
      // eslint-disable-next-line no-console
      console.log(`[${label}] done: ${ok}/${pairs.length}`);
    };

    void runWarmup('startup', warmShiftCache);

    const dailyAt = /^(\d{1,2}):(\d{2})$/.exec(String(process.env.WARMUP_DAILY_AT || '04:30').trim());
    if (dailyAt) {
      const hh = Number(dailyAt[1]);
      const mm = Number(dailyAt[2]);
      const scheduleNext = () => {
        const now = new Date();
        let next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hh, mm);
        if (next <= now.getTime()) next += 24 * 60 * 60 * 1000;
        setTimeout(() => {
          void runWarmup('morning', reloadShiftCache).finally(scheduleNext);
        }, next - now.getTime());
      };
      scheduleNext();
    }
  }
});

server.on('error', (err) => {
  // eslint-disable-next-line no-console
  console.error('Server listen error:', err);
});
