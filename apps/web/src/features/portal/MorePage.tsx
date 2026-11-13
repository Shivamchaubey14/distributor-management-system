import { useQuery } from '@tanstack/react-query';
import {
  TbFileText as FileText,
  TbBuildingBank as Landmark,
  TbLifebuoy as LifeBuoy,
  TbLogout as LogOut,
  TbMail as Mail,
  TbMapPinCheck as MapPinned,
  TbMessageCircle as MessageCircle,
  TbPhone as Phone,
} from 'react-icons/tb';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { formatIndianMobile } from '@dms/domain';
import { localized } from '@dms/i18n';
import { DateText } from '@/components/common/format';
import { LanguageSwitch } from '@/components/common/language-switch';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { logout, profile } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { DetailList, VerificationBadge } from '../parties/shared';
import { ICONS } from '@/lib/icons';

/**
 * Distributor "More": profile, routes, documents and bank status,
 * support, language and sign out. Profile changes go through the dairy in
 * release 1 (Q-12), so this screen is read-only.
 */
export function MorePage() {
  const { t } = useTranslation(['portal', 'parties', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const me = useQuery({ queryKey: ['me', 'profile'], queryFn: ({ signal }) => profile.me(signal) });
  if (me.isPending) return <Skeleton className="h-96" />;
  if (me.isError) return <ErrorState onRetry={() => void me.refetch()} />;
  const { distributor: d, documents, bankAccounts, support } = me.data;
  const address = [
    d.addressLine1,
    d.addressLine2,
    d.locality,
    d.city,
    d.district,
    d.state,
    d.pincode,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="flex flex-col gap-6">
      <Card className="relative overflow-hidden bg-gradient-to-br from-primary to-primary-accent p-5 text-text-on-primary sm:p-6">
        <span
          className="pointer-events-none absolute -right-10 -top-12 size-48 rounded-full bg-surface/10"
          aria-hidden
        />
        <p className="text-sm text-text-on-primary/85">{d.code}</p>
        <h1 className="mt-1 font-display text-title">{d.firmName}</h1>
        <p className="mt-1 text-sm text-text-on-primary/90">{d.ownerName}</p>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {(
          [
            ['/app/retailers', ICONS.retailers, t('nav:retailers')],
            ['/app/retailer-prices', ICONS.prices, t('nav:retailerPrices')],
            ['/app/crates', ICONS.crates, t('more.crates')],
            ['/app/orders', ICONS.orders, t('nav:orders')],
            ['/app/account', ICONS.myAccount, t('nav:myAccount')],
            ['/app/assistant', ICONS.assistant, t('nav:assistant')],
          ] as const
        ).map(([to, Icon, label]) => (
          <Link
            key={to}
            to={to}
            className="flex flex-col items-center gap-2 rounded-xl border border-primary/20 bg-gradient-to-br from-primary-soft to-surface p-4 text-sm font-semibold text-primary-text"
          >
            <span
              className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary"
              aria-hidden
            >
              <Icon className="size-5" />
            </span>
            {label}
          </Link>
        ))}
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-primary/20 bg-gradient-to-br from-primary-soft to-surface p-3">
          <span className="text-caption font-semibold text-text-muted">
            {t('common:language.label')}
          </span>
          <LanguageSwitch />
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>{t('more.profile')}</CardTitle>
            <span className="text-caption text-text-muted">{t('more.profileNote')}</span>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                {
                  label: t('parties:distributors.columns.mobile'),
                  value: <span className="tabular">{formatIndianMobile(d.mobile)}</span>,
                },
                { label: t('parties:distributors.fields.email'), value: d.email },
                { label: t('parties:distributors.fields.gstin'), value: d.gstin },
                { label: t('parties:distributors.fields.pan'), value: d.panMasked },
                { label: t('parties:distributors.fields.address'), value: address },
                {
                  label: t('parties:distributors.fields.approved'),
                  value: d.approvedAt ? <DateText value={d.approvedAt.slice(0, 10)} /> : '—',
                },
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MapPinned className="size-5 text-primary" aria-hidden />
              {t('parties:routes.label')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {d.routes.map((tr) => (
                <li
                  key={tr.id}
                  className="flex items-center justify-between rounded-md bg-surface-muted px-3 py-2 text-sm"
                >
                  <span className="font-semibold">{tr.name}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="size-5 text-primary" aria-hidden />
              {t('parties:distributors.tabs.documents')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {documents.map((doc) => (
                <li key={doc.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span>
                    <span className="block font-semibold">{doc.documentTypeName}</span>
                    {doc.expiryDate ? (
                      <span className="block text-caption text-text-muted">
                        {t('parties:documents.validUntil')} <DateText value={doc.expiryDate} />
                      </span>
                    ) : null}
                    {doc.remarks ? (
                      <span className="block text-caption text-danger-text">{doc.remarks}</span>
                    ) : null}
                  </span>
                  <VerificationBadge status={doc.status} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Landmark className="size-5 text-primary" aria-hidden />
              {t('parties:distributors.tabs.bank')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {bankAccounts.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span>
                    <span className="block font-semibold">{b.bankName ?? b.ifsc}</span>
                    <span className="block text-caption text-text-muted tabular">
                      {b.accountNumberMasked}
                    </span>
                  </span>
                  <VerificationBadge status={b.verificationStatus} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card className="border-fresh/30 bg-gradient-to-br from-success-soft to-surface to-60%">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LifeBuoy className="size-5 text-success-text" aria-hidden />
            {t('more.support')}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {support.phone ? (
            <Button asChild variant="outline">
              <a href={`tel:${support.phone}`}>
                <Phone aria-hidden />
                {formatIndianMobile(support.phone)}
              </a>
            </Button>
          ) : null}
          {support.whatsapp ? (
            <Button asChild variant="outline">
              <a
                href={`https://wa.me/${support.whatsapp.replace('+', '')}`}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle aria-hidden />
                {t('more.whatsapp')}
              </a>
            </Button>
          ) : null}
          {support.email ? (
            <Button asChild variant="outline">
              <a href={`mailto:${support.email}`}>
                <Mail aria-hidden />
                {support.email}
              </a>
            </Button>
          ) : null}
          {support.hoursEn ? (
            <p className="w-full text-sm text-text-muted">
              {localized(support.hoursEn, support.hoursHi, lang)}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <div>
        <Button
          variant="outline"
          className="text-danger-text"
          onClick={async () => {
            await logout();
            navigate('/login', { replace: true });
          }}
        >
          <LogOut aria-hidden />
          {t('common:actions.logout')}
        </Button>
      </div>
    </div>
  );
}
