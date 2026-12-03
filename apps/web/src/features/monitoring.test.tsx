import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import type { MonitoringOverview } from '@dms/contracts';
import { monitoring } from '@/lib/api';
import { ok } from '@/mocks/respond';
import { server } from '@/mocks/server';
import { issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';

const ADMIN = 2;
const OPS = 3;
const SLOW = 30_000;

describe('system health (DEC-070)', () => {
  it(
    'shows every part with its status, and the errors grouped as issues',
    async () => {
      const user = userEvent.setup();
      issueSession(ADMIN);
      await renderApp('/admin/system-health');
      expect(await screen.findByRole('heading', { name: 'System health' })).toBeInTheDocument();
      expect(await screen.findByText('All systems working')).toBeInTheDocument();
      for (const name of ['Database', 'Background worker', 'AI assistant', 'Payments', 'SMS'])
        expect(screen.getByRole('heading', { name })).toBeInTheDocument();
      // SMS is not set up yet (Q-18): shown as such, not as an alert.
      const sms = screen.getByRole('heading', { name: 'SMS' }).closest('div')!.parentElement!;
      expect(within(sms).getByText('Not set up')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      // The open web error, expanded and resolved.
      await user.click(screen.getByRole('button', { name: /reading 'lines'/ }));
      expect(screen.getByText('Stack trace')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Mark resolved' }));
      await waitFor(() => expect(screen.getByText('No errors recorded.')).toBeInTheDocument());
    },
    SLOW,
  );

  it(
    'puts a banner on every admin page while a part is down',
    async () => {
      issueSession(ADMIN);
      const healthy = await monitoring.overview();
      const down: MonitoringOverview = {
        ...healthy,
        overall: 'DOWN',
        components: healthy.components.map((c) =>
          c.key === 'database' ? { ...c, status: 'DOWN', detail: 'connect ECONNREFUSED' } : c,
        ),
      };
      const sse = `data: ${JSON.stringify({ type: 'overview', overview: down })}\n\n`;
      server.use(
        http.post(
          '/api/v1/monitoring/stream',
          () => new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } }),
        ),
        http.get('/api/v1/monitoring', () => ok(down)),
      );
      await renderApp('/admin/orders');
      const banner = await screen.findByRole('alert');
      expect(banner).toHaveTextContent('1 part of the system has a problem: Database');
      expect(within(banner).getByRole('link', { name: 'System health' })).toHaveAttribute(
        'href',
        '/admin/system-health',
      );
    },
    SLOW,
  );

  it(
    'is only for people who watch the system',
    async () => {
      issueSession(OPS);
      await renderApp('/admin');
      expect(
        await screen.findByRole('navigation', { name: /administration/i }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'System health' })).not.toBeInTheDocument();
      await expect(monitoring.overview()).rejects.toMatchObject({ status: 403 });
    },
    SLOW,
  );
});
