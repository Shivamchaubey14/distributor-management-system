/**
 * One icon per concept, used by both sidebars and every page that shows the
 * same thing (filters, report lists, stat cards, quick links), so "Orders" or
 * "Distributors" always look the same (asked for by the business, 23 Nov 2026).
 * Tabler icons (DEC-029). Trucks are kept for dispatch and delivery, so
 * distributors use the warehouse.
 */
import {
  TbBell,
  TbSparkles,
  TbBox,
  TbBuildingStore,
  TbBuildingWarehouse,
  TbCalendarOff,
  TbChartBar,
  TbClipboardList,
  TbClockHour3,
  TbFileInvoice,
  TbCurrencyRupee,
  TbDots,
  TbFileCheck,
  TbFileText,
  TbHome,
  TbLayoutDashboard,
  TbListCheck,
  TbListDetails,
  TbHeartRateMonitor,
  TbFileUpload,
  TbRoute,
  TbTruckDelivery,
  TbPackage,
  TbRuler,
  TbSettings,
  TbShieldCheck,
  TbShoppingCart,
  TbStopwatch,
  TbTags,
  TbUser,
  TbUsers,
  TbWallet,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';

export const ICONS = {
  dashboard: TbLayoutDashboard,
  /** The AI assistant (DEC-066). */
  assistant: TbSparkles,
  home: TbHome,
  orders: TbClipboardList,
  newOrder: TbShoppingCart,
  demandSheet: TbListCheck,
  crates: TbBox,
  accounts: TbWallet,
  myAccount: TbWallet,
  distributors: TbBuildingWarehouse,
  registrations: TbFileCheck,
  retailers: TbBuildingStore,
  products: TbPackage,
  categories: TbTags,
  prices: TbCurrencyRupee,
  reports: TbChartBar,
  routes: TbRoute,
  deliveryCycles: TbStopwatch,
  holidays: TbCalendarOff,
  uom: TbRuler,
  crateTypes: TbBox,
  documentTypes: TbFileText,
  users: TbUsers,
  roles: TbShieldCheck,
  settings: TbSettings,
  auditLog: TbListDetails,
  systemHealth: TbHeartRateMonitor,
  notifications: TbBell,
  more: TbDots,
  profile: TbUser,
  upload: TbFileUpload,
  dispatch: TbTruckDelivery,
  orderWindows: TbClockHour3,
  grn: TbFileInvoice,
  stock: TbBuildingWarehouse,
} as const satisfies Record<string, IconType>;

export type IconKey = keyof typeof ICONS;
