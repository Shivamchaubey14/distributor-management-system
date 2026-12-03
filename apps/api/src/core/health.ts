/**
 * Health checks (ARCHITECTURE §10). /health/live says the process is up;
 * /health/ready says it can serve: every configured dependency (database,
 * Redis) answers within the time limit. A dependency not configured yet is
 * reported as "skipped" and does not fail readiness.
 */
import { Router } from 'express';

export type Probe = () => Promise<void>;
export type Probes = Partial<Record<'database' | 'redis', Probe>>;

const TIMEOUT_MS = 2000;

async function run(probe: Probe): Promise<'up' | 'down'> {
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)),
    ]);
    return 'up';
  } catch {
    return 'down';
  }
}

export function healthRouter(probes: Probes, version: string): Router {
  const router = Router();
  router.get('/live', (_req, res) => {
    res.json({ status: 'ok', version, uptimeSeconds: Math.round(process.uptime()) });
  });
  router.get('/ready', async (_req, res) => {
    const names = ['database', 'redis'] as const;
    const checks = Object.fromEntries(
      await Promise.all(
        names.map(async (n) => [n, probes[n] ? await run(probes[n]) : 'skipped'] as const),
      ),
    ) as Record<(typeof names)[number], 'up' | 'down' | 'skipped'>;
    const ready = Object.values(checks).every((c) => c !== 'down');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', checks });
  });
  return router;
}
