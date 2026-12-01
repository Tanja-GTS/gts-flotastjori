import { Router } from 'express';
import { shiftsRouter } from './shifts';
import { patternsRouter } from './patterns';
import { generateRouter } from './generate';
import { debugRouter } from './debug';
import { busesRouter } from './buses';
import { driversRouter } from './drivers';
import { timonRouter } from './timon';
import { workspacesRouter } from './workspaces';
import { reportRouter } from './report';
import { timetablesRouter } from './timetables';
import { dutyRouter } from './duty';
import { bokanirRouter } from './bokanir';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'fleet-scheduler-backend', api: true });
});

apiRouter.use('/shifts', shiftsRouter);
apiRouter.use('/patterns', patternsRouter);
apiRouter.use('/generate', generateRouter);
apiRouter.use('/buses', busesRouter);
apiRouter.use('/drivers', driversRouter);
apiRouter.use('/timon', timonRouter);
apiRouter.use('/workspaces', workspacesRouter);
apiRouter.use('/report', reportRouter);
apiRouter.use('/timetables', timetablesRouter);
apiRouter.use('/duty', dutyRouter);
apiRouter.use('/bokanir', bokanirRouter);

function boolEnv(name: string): boolean {
  const raw = String(process.env[name] || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

const nodeEnv = String(process.env.NODE_ENV || '').trim().toLowerCase();
const isProd = nodeEnv === 'production';
const authEnabled = boolEnv('AUTH_ENABLED');
const publicDebugEnabled = boolEnv('PUBLIC_DEBUG_ENDPOINTS');

// Debug endpoints are useful during setup, but they must not be accidentally public in production.
// - In dev/test: always mount.
// - In production: mount only if auth is enabled (so debug is protected), OR if PUBLIC_DEBUG_ENDPOINTS is explicitly enabled.
if (!isProd || authEnabled || publicDebugEnabled) {
  apiRouter.use('/debug', debugRouter);
}
