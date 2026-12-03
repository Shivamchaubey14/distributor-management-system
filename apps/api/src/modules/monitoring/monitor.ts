/**
 * The monitor (DEC-070): runs every check on a timer (15 s), keeps the latest
 * picture, opens an incident when a part goes down or degrades and closes it
 * when the part recovers, and tells people at once: the live dashboard
 * (Server-Sent Events) and the watchers' inbox and phones. Errors captured by
 * the error handler or reported by the clients come in here too.
 */
import type { Logger } from 'pino';
import type {
  ComponentHealth,
  ComponentKey,
  ComponentStatus,
  Incident,
  MonitoringEvent,
  MonitoringOverview,
} from '@dms/contracts';
import type { PushSender } from '../../core/push';
import { alertWatchers } from './alerts';
import { checkAll, type CheckConfig } from './checks';
import { issueDto, recordError, type CapturedError } from './errors';

/** What people call each part, in both languages (alerts). */
export const COMPONENT_NAMES: Record<ComponentKey, [string, string]> = {
  api: ['The API', 'API'],
  database: ['The database', 'डेटाबेस'],
  redis: ['Redis (shared cache and limits)', 'Redis (साझा कैश और सीमाएँ)'],
  worker: ['The background worker', 'बैकग्राउंड वर्कर'],
  outbox: ['The notification queue', 'सूचना कतार'],
  ai: ['The AI assistant', 'AI सहायक'],
  payments: ['Payments', 'भुगतान'],
  push: ['Push notifications', 'पुश सूचनाएँ'],
  sms: ['SMS', 'SMS'],
  storage: ['File storage', 'फ़ाइल भंडारण'],
  pdf: ['PDF reports', 'PDF रिपोर्ट'],
};

const BAD: ComponentStatus[] = ['DOWN', 'DEGRADED'];
const rank: Record<ComponentStatus, number> = { UP: 0, NOT_CONFIGURED: 0, DEGRADED: 1, DOWN: 2 };

export interface MonitorDeps extends CheckConfig {
  logger: Logger;
  push?: PushSender;
  /** How often to check (ms). */
  everyMs?: number;
  /** A part that just went bad is checked again after this long before anyone is alerted (ms). */
  confirmMs?: number;
}

type Listener = (e: MonitoringEvent) => void;

const incidentDto = (i: {
  id: number;
  component: string;
  status: string;
  message: string;
  startedAt: Date;
  resolvedAt: Date | null;
}): Incident => ({
  id: i.id,
  component: i.component as ComponentKey,
  status: i.status as ComponentStatus,
  detail: i.message,
  startedAt: i.startedAt.toISOString(),
  resolvedAt: i.resolvedAt?.toISOString() ?? null,
});

export class Monitor {
  private last: ComponentHealth[] = [];
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<ComponentHealth[]> | null = null;
  /** New-error alerts sent in the current 10 minutes (a burst sends at most a few). */
  private errorAlerts: number[] = [];
  /** Parts seen bad once and not yet confirmed (one slow answer is not an incident). */
  private suspect = new Set<ComponentKey>();
  private recheck: ReturnType<typeof setTimeout> | null = null;

  constructor(private deps: MonitorDeps) {}

  start() {
    if (this.timer) return;
    void this.checkNow();
    this.timer = setInterval(() => void this.checkNow(), this.deps.everyMs ?? 15_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.recheck) clearTimeout(this.recheck);
    this.timer = null;
    this.recheck = null;
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: MonitoringEvent) {
    for (const fn of this.listeners) {
      try {
        fn(e);
      } catch {
        // a closed stream
      }
    }
  }

  /** Run the checks now (one run at a time) and act on what changed. */
  checkNow(): Promise<ComponentHealth[]> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<ComponentHealth[]> {
    const now = await checkAll(this.deps);
    this.last = now;
    try {
      await this.incidents(now);
    } catch (err) {
      this.deps.logger.error({ err }, 'monitoring: incidents could not be updated');
    }
    this.emit({ type: 'overview', overview: await this.overview() });
    return now;
  }

  /**
   * Open, change or close incidents from the new picture; announce each change.
   * A part that was fine and now looks bad is checked again shortly (confirmMs)
   * and only then counts: two bad checks in a row, as uptime monitors do.
   */
  private async incidents(now: ComponentHealth[]) {
    const { db } = this.deps;
    const open = await db.systemIncident.findMany({ where: { resolvedAt: null } });
    const unconfirmed: ComponentKey[] = [];
    for (const c of now) {
      const current = open.find((i) => i.component === c.key);
      const bad = BAD.includes(c.status);
      if (!bad) this.suspect.delete(c.key);
      if (bad && !current && !this.suspect.has(c.key)) {
        unconfirmed.push(c.key);
        continue;
      }
      this.suspect.delete(c.key);
      if (bad && current?.status === c.status) continue;
      if (current) {
        const closed = await db.systemIncident.update({
          where: { id: current.id },
          data: { resolvedAt: new Date() },
        });
        if (!bad) {
          this.emit({ type: 'incident', incident: incidentDto(closed) });
          await this.announce(c.key, 'RECOVERED', c.detail, closed.id);
          continue;
        }
      }
      if (!bad) continue;
      const made = await db.systemIncident.create({
        data: { component: c.key, status: c.status, message: (c.detail ?? c.status).slice(0, 500) },
      });
      this.emit({ type: 'incident', incident: incidentDto(made) });
      await this.announce(c.key, c.status as 'DOWN' | 'DEGRADED', c.detail, made.id);
    }
    for (const key of unconfirmed) this.suspect.add(key);
    if (unconfirmed.length && !this.recheck) {
      this.recheck = setTimeout(() => {
        this.recheck = null;
        void this.checkNow();
      }, this.deps.confirmMs ?? 5_000);
      this.recheck.unref();
    }
  }

  private async announce(
    key: ComponentKey,
    what: 'DOWN' | 'DEGRADED' | 'RECOVERED',
    detail: string | null,
    incidentId: number,
  ) {
    const [en, hi] = COMPONENT_NAMES[key];
    const titles = {
      DOWN: [`${en} is down`, `${hi} बंद है`],
      DEGRADED: [`${en} has a problem`, `${hi} में समस्या है`],
      RECOVERED: [`${en} is working again`, `${hi} फिर से चल रहा है`],
    }[what];
    this.deps.logger[what === 'RECOVERED' ? 'info' : 'error'](
      { component: key, what, detail },
      'monitoring: status changed',
    );
    await alertWatchers(
      this.deps.db,
      this.deps.push,
      this.deps.logger,
      what === 'RECOVERED' ? 'monitoring.recovered' : 'monitoring.incident',
      {
        titleEn: titles[0]!,
        titleHi: titles[1]!,
        bodyEn:
          detail ?? (what === 'RECOVERED' ? 'Back to normal.' : 'See the system health page.'),
        bodyHi: detail
          ? `विवरण: ${detail}`
          : what === 'RECOVERED'
            ? 'सब सामान्य है।'
            : 'सिस्टम हेल्थ पेज देखें।',
      },
      { type: 'incident', id: incidentId },
    );
  }

  /** An error from the API, the worker or a client: grouped, streamed, and announced when new. */
  async captureError(e: CapturedError) {
    try {
      const { issue, announce } = await recordError(this.deps.db, e);
      this.emit({ type: 'error', issue: issueDto(issue) });
      const now = Date.now();
      this.errorAlerts = this.errorAlerts.filter((t) => now - t < 600_000);
      if (announce && this.errorAlerts.length < 5) {
        this.errorAlerts.push(now);
        await alertWatchers(
          this.deps.db,
          this.deps.push,
          this.deps.logger,
          'monitoring.error',
          {
            titleEn: `New error (${e.source}): ${issue.message}`.slice(0, 150),
            titleHi: `नई त्रुटि (${e.source}): ${issue.message}`.slice(0, 150),
            bodyEn: issue.location ? `At ${issue.location}` : 'See the system health page.',
            bodyHi: issue.location ? `यहाँ: ${issue.location}` : 'सिस्टम हेल्थ पेज देखें।',
          },
          { type: 'error', id: issue.id },
        );
      }
    } catch (err) {
      this.deps.logger.error({ err }, 'monitoring: error could not be recorded');
    }
  }

  /** The dashboard's picture: every part, incidents, recent errors. */
  async overview(): Promise<MonitoringOverview> {
    const { db } = this.deps;
    const components = this.last.length ? this.last : await this.checkNow();
    const week = new Date(Date.now() - 7 * 86_400_000);
    const hour = new Date(Date.now() - 3_600_000);
    const [open, recent, errors, lastHour] = await Promise.all([
      db.systemIncident.findMany({ where: { resolvedAt: null }, orderBy: { startedAt: 'desc' } }),
      db.systemIncident.findMany({
        where: { startedAt: { gte: week }, resolvedAt: { not: null } },
        orderBy: { startedAt: 'desc' },
        take: 50,
      }),
      db.systemError.findMany({ orderBy: { lastSeenAt: 'desc' }, take: 50 }),
      db.systemError.count({ where: { lastSeenAt: { gte: hour } } }),
    ]).catch(() => [[], [], [], 0] as const);
    const worst = components.reduce<ComponentStatus>(
      (w, c) => (rank[c.status] > rank[w] ? c.status : w),
      'UP',
    );
    return {
      overall: worst,
      components,
      openIncidents: open.map(incidentDto),
      recentIncidents: recent.map(incidentDto),
      errors: errors.map(issueDto),
      errorsLastHour: lastHour,
      checkedAt: components[0]?.checkedAt ?? new Date().toISOString(),
    };
  }
}
