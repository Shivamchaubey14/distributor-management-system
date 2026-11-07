import enAdminOrders from '../locales/en/adminOrders.json';
import enAccounts from '../locales/en/accounts.json';
import enAssistant from '../locales/en/assistant.json';
import enAdministration from '../locales/en/administration.json';
import enAuth from '../locales/en/auth.json';
import enCatalogue from '../locales/en/catalogue.json';
import enCommon from '../locales/en/common.json';
import enCrates from '../locales/en/crates.json';
import enDashboard from '../locales/en/dashboard.json';
import enErrors from '../locales/en/errors.json';
import enMasters from '../locales/en/masters.json';
import enMobile from '../locales/en/mobile.json';
import enNav from '../locales/en/nav.json';
import enNotifications from '../locales/en/notifications.json';
import enReports from '../locales/en/reports.json';
import enOrders from '../locales/en/orders.json';
import enParties from '../locales/en/parties.json';
import enPortal from '../locales/en/portal.json';
import enShell from '../locales/en/shell.json';
import enShowcase from '../locales/en/showcase.json';
import enUi from '../locales/en/ui.json';
import enValidation from '../locales/en/validation.json';
import enStock from '../locales/en/stock.json';
import enMonitoring from '../locales/en/monitoring.json';
import hiAdminOrders from '../locales/hi/adminOrders.json';
import hiAccounts from '../locales/hi/accounts.json';
import hiAssistant from '../locales/hi/assistant.json';
import hiAdministration from '../locales/hi/administration.json';
import hiAuth from '../locales/hi/auth.json';
import hiCatalogue from '../locales/hi/catalogue.json';
import hiCommon from '../locales/hi/common.json';
import hiCrates from '../locales/hi/crates.json';
import hiDashboard from '../locales/hi/dashboard.json';
import hiErrors from '../locales/hi/errors.json';
import hiMasters from '../locales/hi/masters.json';
import hiMobile from '../locales/hi/mobile.json';
import hiNav from '../locales/hi/nav.json';
import hiNotifications from '../locales/hi/notifications.json';
import hiReports from '../locales/hi/reports.json';
import hiOrders from '../locales/hi/orders.json';
import hiParties from '../locales/hi/parties.json';
import hiPortal from '../locales/hi/portal.json';
import hiShell from '../locales/hi/shell.json';
import hiShowcase from '../locales/hi/showcase.json';
import hiUi from '../locales/hi/ui.json';
import hiValidation from '../locales/hi/validation.json';
import hiStock from '../locales/hi/stock.json';
import hiMonitoring from '../locales/hi/monitoring.json';

/**
 * Translation catalogues, one namespace per file. Add a namespace here in both
 * languages; `pnpm i18n:check` fails the build if the two drift apart.
 */
export const resources = {
  en: {
    common: enCommon,
    nav: enNav,
    validation: enValidation,
    errors: enErrors,
    orders: enOrders,
    ui: enUi,
    showcase: enShowcase,
    mobile: enMobile,
    auth: enAuth,
    shell: enShell,
    masters: enMasters,
    catalogue: enCatalogue,
    dashboard: enDashboard,
    parties: enParties,
    portal: enPortal,
    adminOrders: enAdminOrders,
    crates: enCrates,
    notifications: enNotifications,
    reports: enReports,
    administration: enAdministration,
    accounts: enAccounts,
    stock: enStock,
    monitoring: enMonitoring,
    assistant: enAssistant,
  },
  hi: {
    common: hiCommon,
    nav: hiNav,
    validation: hiValidation,
    errors: hiErrors,
    orders: hiOrders,
    ui: hiUi,
    showcase: hiShowcase,
    mobile: hiMobile,
    auth: hiAuth,
    shell: hiShell,
    masters: hiMasters,
    catalogue: hiCatalogue,
    dashboard: hiDashboard,
    parties: hiParties,
    portal: hiPortal,
    adminOrders: hiAdminOrders,
    crates: hiCrates,
    notifications: hiNotifications,
    reports: hiReports,
    administration: hiAdministration,
    accounts: hiAccounts,
    stock: hiStock,
    monitoring: hiMonitoring,
    assistant: hiAssistant,
  },
} as const;

export type Namespace = keyof (typeof resources)['en'];
export const NAMESPACES = Object.keys(resources.en) as Namespace[];
