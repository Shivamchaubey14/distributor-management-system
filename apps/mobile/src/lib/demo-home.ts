/**
 * Home data in the shapes the API returns to the web portal
 * (DistributorDashboard and AccountTotals from @dms/contracts), computed from
 * the demo orders (./demo-orders), so Home always agrees with the Orders tab:
 * place, change, cancel, accept or pay an order and Home follows.
 *
 * With the API (LIVE): GET /dashboard/distributor, GET /accounts/me and
 * GET /me/profile, in the same shapes, so the screen stays as it is.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import type { AccountTotals, DistributorDashboard } from '@dms/contracts';
import { accounts, LIVE, orders as ordersApi, profile as profileApi } from './api';
import { remember, useHydrate } from './offline/cache';
import { buildAccount, buildDashboard, PROFILE, useOrders } from './demo-orders';
import { useRetailers } from './demo-retailers';

export interface HomeData {
  /** Who the home belongs to (the web shows it in the welcome card). */
  profile: typeof PROFILE;
  dashboard: DistributorDashboard;
  account: AccountTotals;
}

export function useHome() {
  const orders = useOrders((s) => s.orders);
  const accountPayments = useOrders((s) => s.accountPayments);
  const missing = useRetailers((s) => s.retailers.filter((r) => r.latitude === null).length);
  // Stands in for the network: the first load (and pull to refresh) takes a moment.
  const load = useQuery({
    queryKey: ['home'],
    queryFn: () => new Promise<number>((r) => setTimeout(() => r(Date.now()), 450)),
    staleTime: 60_000,
    enabled: !LIVE,
  });
  const live = useQuery({
    queryKey: ['home', 'live'],
    enabled: LIVE,
    staleTime: 30_000,
    queryFn: async (): Promise<HomeData> => {
      const [dashboard, statement, me] = await Promise.all([
        ordersApi.distributorDashboard(),
        accounts.mine(),
        profileApi.me(),
      ]);
      const d = me.distributor;
      return {
        profile: {
          fullName: d.ownerName,
          firmName: d.firmName,
          code: d.code ?? '',
          route: d.routes.find((r) => r.isPrimary)?.name ?? '',
        },
        dashboard,
        account: statement.summary,
      };
    },
  });
  // Offline (NFR-OFF-02): Home as last read until the API answers.
  const [cached, setCached] = useState<HomeData | undefined>(undefined);
  useHydrate<HomeData>('home', setCached);
  useEffect(() => {
    if (live.data) remember('home', live.data);
  }, [live.data]);
  const data = useMemo<HomeData | undefined>(
    () =>
      load.data
        ? {
            profile: PROFILE,
            dashboard: withRetailerAlert(buildDashboard(orders, new Date()), missing),
            account: buildAccount(orders, accountPayments),
          }
        : undefined,
    [orders, accountPayments, missing, load.data],
  );
  if (LIVE) return { data: live.data ?? cached, refetch: live.refetch };
  return { data, refetch: load.refetch };
}

/** Shops without a GPS location, from the retailers list (FR-DASH-05). */
function withRetailerAlert(d: DistributorDashboard, missing: number): DistributorDashboard {
  const alerts = d.alerts.filter((a) => a.kind !== 'RETAILER_LOCATION_MISSING');
  if (missing)
    alerts.splice(alerts[0]?.kind === 'DELIVERY_TO_ACCEPT' ? 1 : 0, 0, {
      kind: 'RETAILER_LOCATION_MISSING',
      count: missing,
    });
  return { ...d, alerts };
}
