/**
 * Contract check (milestone 3.10): every read the web and phone screens make,
 * through the apps' own client (which checks each reply against the shared
 * contracts), against the API on the database in .env, as the demo admin,
 * Super Admin and a distributor. Run: pnpm --filter @dms/api contract:check
 */
/* eslint-disable no-console -- a command-line check prints its results */
import '../src/openapi/zod-setup';
import { generateKeyPairSync } from 'node:crypto';
import { pino } from 'pino';
import * as C from '../../../packages/api-client/src/index';
import { createApp } from '../src/app';
import { createDb } from '../src/core/db';
import { buildAuthDeps } from '../src/modules/auth/deps';
import { startSession } from '../src/modules/auth/sessions';

const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
const env = {
  NODE_ENV: 'test',
  CORS_ORIGINS: [],
  JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
  JWT_KEY_ID: 't',
  DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
  FILES_DIR: 'storage',
} as never;
const db = createDb(process.env.DATABASE_URL!, 2);
const log = pino({ level: 'silent' });
const auth = await buildAuthDeps(env, db, log);
const app = createApp({ env, logger: log, auth });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
const tokenFor = async (mobile: string) => {
  const u = await db.user.findFirstOrThrow({ where: { mobile } });
  const s = await startSession(
    db,
    auth.keys,
    u,
    { deviceUid: `contract-${u.id}`, platform: 'ANDROID' },
    { ip: null, userAgent: null, requestId: 'c' },
    'contract',
  );
  return s.accessToken;
};
const clientFor = (token: string) =>
  C.createApiClient({
    baseUrl: base,
    getAccessToken: () => token,
    refresh: async () => false,
    onSessionExpired: () => {},
    getLanguage: () => 'en',
  });
const admin = clientFor(await tokenFor('+919800000002'));
const govind = clientFor(await tokenFor('+919876543210'));
const superAdmin = clientFor(await tokenFor('+919800000001'));
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const range = { dateFrom: `${today.slice(0, 8)}01`, dateTo: today };
let fails = 0;
async function check(name: string, run: () => Promise<unknown>) {
  try {
    await run();
    console.log('ok  ', name);
  } catch (e) {
    fails++;
    const err = e as { code?: string; status?: number; message?: string };
    console.log('FAIL', name, err.status ?? '', err.code ?? '', String(err.message).slice(0, 160));
  }
}
const A = {
  auth: C.authApi(admin),
  orders: C.ordersApi(admin),
  acc: C.accountsApi(admin),
  crates: C.cratesApi(admin),
  notes: C.notificationsApi(admin),
  grn: C.grnApi(admin),
  rep: C.reportsApi(admin),
  dist: C.distributorsApi(admin),
  ret: C.retailersAdminApi(admin),
  adm: C.administrationApi(admin),
  cat: C.catalogueAdminApi(admin),
  dash: C.dashboardApi(admin),
  masters: C.mastersApi(admin),
};
const G = {
  auth: C.authApi(govind),
  orders: C.ordersApi(govind),
  acc: C.accountsApi(govind),
  crates: C.cratesApi(govind),
  profile: C.profileApi(govind),
  notes: C.notificationsApi(govind),
  rep: C.reportsApi(govind),
  ret: C.retailersAdminApi(govind),
};
await check('auth.me', () => A.auth.me());
await check('auth.publicConfig', () => A.auth.publicConfig());
await check('dashboard.admin', () => A.dash.admin({ date: today }));
await check('orders.list (staff)', () => A.orders.list({ page: 1, pageSize: 20 }));
const first = (await db.order.findFirst({ where: { status: 'DELIVERED' } }))!;
await check('orders.get (staff)', () => A.orders.get(first.id));
await check('orders.windowBoard', () => A.orders.windowBoard());
await check('orders.dispatchBoard', () => A.orders.dispatchBoard({ date: today, cycle: 'AM' }));
await check('orders.demandSheet', () => A.orders.demandSheet({ date: today, cycle: 'AM' }));
await check('accounts.list', () => A.acc.list({ page: 1, pageSize: 20 }));
await check('accounts.overview', () => A.acc.overview());
await check('accounts.statement', () => A.acc.statement(first.distributorId));
await check('crates.types', () => A.crates.types());
await check('crates.transactions', () => A.crates.transactions({ page: 1, pageSize: 20 }));
await check('crates.balances', () =>
  A.crates.balances({ partyType: 'DISTRIBUTOR', page: 1, pageSize: 20 }),
);
await check('crates.daily', () =>
  A.crates.daily({ dateFrom: today, dateTo: today, distributorId: first.distributorId }),
);
await check('notifications.list', () => A.notes.list({ page: 1, pageSize: 20 }));
await check('notifications.unreadCount', () => A.notes.unreadCount());
await check('announcements', () => A.notes.announcements({ page: 1 }));
await check('grn.list', () => A.grn.list({}));
await check('grn.expected', () => A.grn.expected(today));
await check('grn.stock', () => A.grn.stock(today));
for (const code of [
  'daily-orders',
  'cycle-summary',
  'monthly-orders',
  'product-wise',
  'distributor-wise',
  'route-wise',
  'delivery',
  'cancelled-orders',
  'crate-movements',
  'crate-balances',
  'distributor-performance',
] as const)
  await check(`reports.run ${code}`, () => A.rep.run(code, range));
await check('reports.exports', () => A.rep.exports());
await check('distributors.list', () => A.dist.list({ page: 1, pageSize: 20 }));
await check('distributors.stats', () => A.dist.stats({}));
await check('distributors.get', () => A.dist.get(first.distributorId));
await check('distributors.documents', () => A.dist.documents(first.distributorId));
await check('distributors.bankAccounts', () => A.dist.bankAccounts(first.distributorId));
await check('retailers.list', () => A.ret.list({ page: 1, pageSize: 20 }));
await check('retailers.stats', () => A.ret.stats({}));
await check('users', () => A.adm.users({ page: 1, pageSize: 20 }));
await check('roles', () => A.adm.roles());
// Settings are the Super Admin's (an Admin is refused, as in the demo).
await check('settings (super admin)', () => C.administrationApi(superAdmin).settings());
await check('auditLogs', () => A.adm.auditLogs({ page: 1, pageSize: 20 }));
await check('products', () => A.cat.products({ page: 1, pageSize: 20 }));
await check('prices', () => A.cat.prices({ page: 1, pageSize: 20 }));
await check('masters.routes', () => A.masters.routes.list());
await check('masters.deliveryCycles', () => A.masters.deliveryCycles.list());
// The distributor's screens.
await check('G auth.me', () => G.auth.me());
await check('G dashboard', () => G.orders.distributorDashboard());
await check('G slots', () => G.orders.slots());
await check('G catalogue', () => G.orders.catalogue(undefined));
await check('G orders.list', () => G.orders.list({ page: 1, pageSize: 20 }));
const mine = (await db.order.findFirst({ where: { distributor: { mobile: '+919876543210' } } }))!;
await check('G orders.get', () => G.orders.get(mine.id));
await check('G repeatCart', () => G.orders.repeatCart(mine.id));
await check('G accounts.mine', () => G.acc.mine());
await check('G paymentOptions', () => G.acc.paymentOptions(mine.id));
await check('G profile', () => G.profile.me());
await check('G crates.balances', () =>
  G.crates.balances({ partyType: 'RETAILER', page: 1, pageSize: 20 }),
);
await check('G crates.daily', () => G.crates.daily({ dateFrom: today, dateTo: today }));
await check('G retailers', () => G.ret.list({ page: 1, pageSize: 20 }));
await check('G report daily-orders', () => G.rep.run('daily-orders', range));
console.log(`\n${fails} failed`);
server.close();
await db.$disconnect();
process.exit(fails ? 1 : 0);
