import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbBell as Bell,
  TbChecks as CheckCheck,
  TbSpeakerphone as Megaphone,
  TbSend as Send,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { AnnouncementInput, Notification } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { TimeText } from '@/components/common/format';
import { FormField } from '@/components/common/forms';
import { SearchSelect } from '@/components/common/search-select';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import {
  Badge,
  Card,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/primitives';
import { catalogueAdmin, masters, notifications } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { ICONS } from '@/lib/icons';

const ENTITY_ICONS: Record<string, IconType> = {
  order: ICONS.orders,
  distributor: ICONS.registrations,
  document: ICONS.documentTypes,
  crate_txn: ICONS.crates,
  announcement: Megaphone,
  account: ICONS.accounts,
};

/** Where tapping a notification goes (FR-NTF-01 deep links). */
function linkFor(n: Notification, base: '/admin' | '/app'): string | null {
  if (n.entityType === 'order' && n.entityId) return `${base}/orders/${n.entityId}`;
  if (n.entityType === 'distributor' && n.entityId)
    return base === '/admin' ? `/admin/distributors/${n.entityId}` : '/app/more';
  if (n.entityType === 'document') return base === '/admin' ? null : '/app/more';
  if (n.entityType === 'account' && n.entityId)
    return base === '/admin' ? `/admin/accounts/${n.entityId}` : '/app/account';
  if (n.entityType === 'order_window')
    return base === '/admin' ? '/admin/order-windows' : '/app/orders/new';
  if (n.entityType === 'crate_txn') return base === '/admin' ? '/admin/crates' : '/app/crates';
  return null;
}

/** Inbox for both shells, plus announcements for staff who may send them (FR-NTF-01, FR-NTF-05). */
export function NotificationsPage() {
  const { t } = useTranslation('notifications');
  const canAnnounce = usePermission('announcements.send');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} description={t('description')} />
      {canAnnounce ? (
        <Tabs defaultValue="inbox" className="flex flex-col gap-4">
          <TabsList className="self-start">
            <TabsTrigger value="inbox">{t('tabs.inbox')}</TabsTrigger>
            <TabsTrigger value="announcements">{t('tabs.announcements')}</TabsTrigger>
          </TabsList>
          <TabsContent value="inbox">
            <Inbox />
          </TabsContent>
          <TabsContent value="announcements">
            <Announcements />
          </TabsContent>
        </Tabs>
      ) : (
        <Inbox />
      )}
    </div>
  );
}

function Inbox() {
  const { t } = useTranslation('notifications');
  const lang = useLanguage();
  const navigate = useNavigate();
  const base = useLocation().pathname.startsWith('/app') ? '/app' : '/admin';
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const query = { unread: unreadOnly ? 'true' : undefined, page, pageSize: 20 };
  const list = useQuery({
    queryKey: ['notifications', 'list', query],
    queryFn: ({ signal }) => notifications.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const readAll = useMutation({
    mutationFn: () => notifications.markAllRead(),
    onSuccess: () => {
      refresh();
      toast.success(t('allRead'));
    },
    onError: showApiError,
  });
  const open = async (n: Notification) => {
    if (!n.readAt) {
      await notifications.markRead(n.id).catch(() => {});
      refresh();
    }
    const to = linkFor(n, base);
    if (to) navigate(to);
  };
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="radiogroup"
          aria-label={t('filter')}
          className="inline-flex rounded-full bg-primary-soft p-1 ring-1 ring-primary-soft-hover"
        >
          {([false, true] as const).map((v) => (
            <button
              key={String(v)}
              type="button"
              role="radio"
              aria-checked={unreadOnly === v}
              onClick={() => {
                setUnreadOnly(v);
                setPage(1);
              }}
              className={cn(
                'h-8 rounded-full px-4 text-label font-semibold transition-colors',
                unreadOnly === v
                  ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                  : 'text-primary-text hover:bg-surface/80',
              )}
            >
              {v ? t('unread') : t('all')}
            </button>
          ))}
        </div>
        <Button variant="outline" loading={readAll.isPending} onClick={() => readAll.mutate()}>
          <CheckCheck aria-hidden />
          {t('markAllRead')}
        </Button>
      </div>
      {list.isError ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <Skeleton className="h-64" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={Bell} title={unreadOnly ? t('emptyUnread') : t('empty')} />
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-border">
            {rows.map((n) => {
              const Icon = ENTITY_ICONS[n.entityType ?? ''] ?? Bell;
              const unread = !n.readAt;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => void open(n)}
                    className={cn(
                      'flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-primary-soft/50',
                      unread && 'bg-gradient-to-r from-primary-soft/70 to-surface',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-10 shrink-0 items-center justify-center rounded-xl shadow-sm',
                        unread
                          ? 'bg-gradient-to-br from-primary-accent to-primary text-text-on-primary'
                          : 'bg-surface-muted text-text-muted',
                      )}
                      aria-hidden
                    >
                      <Icon className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            'text-sm',
                            unread ? 'font-bold text-text' : 'font-semibold text-text-neutral',
                          )}
                        >
                          {localized(n.titleEn, n.titleHi, lang)}
                        </span>
                        {unread ? (
                          <span
                            className="size-2 rounded-full bg-primary"
                            aria-label={t('unreadMark')}
                          />
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-sm text-text-muted">
                        {localized(n.bodyEn, n.bodyHi, lang)}
                      </span>
                      <span className="mt-1 block text-caption text-text-muted">
                        <TimeText value={n.createdAt} withDate />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {total > page * 20 ? (
            <div className="border-t border-border p-3 text-center">
              <Button variant="ghost" onClick={() => setPage((p) => p + 1)}>
                {t('older')}
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}

type Target = AnnouncementInput['target']['kind'];

function Announcements() {
  const { t } = useTranslation(['notifications', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const key = useRef(crypto.randomUUID());
  const [form, setForm] = useState({ titleEn: '', titleHi: '', bodyEn: '', bodyHi: '' });
  const [target, setTarget] = useState<Target>('ALL');
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const options = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
  });
  const history = useQuery({
    queryKey: ['notifications', 'announcements'],
    queryFn: ({ signal }) => notifications.announcements({ page: 1 }, signal),
  });

  const send = useMutation({
    mutationFn: () =>
      notifications.announce(
        {
          ...form,
          target:
            target === 'ALL'
              ? { kind: 'ALL' }
              : target === 'ROUTES'
                ? { kind: 'ROUTES', routeIds: picked }
                : { kind: 'DISTRIBUTORS', distributorIds: picked },
        },
        key.current,
      ),
    onSuccess: (a) => {
      key.current = crypto.randomUUID();
      setForm({ titleEn: '', titleHi: '', bodyEn: '', bodyHi: '' });
      setPicked([]);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success(t('announce.sent', { count: a.recipientCount }));
    },
    onError: showApiError,
  });

  const choices =
    target === 'ROUTES'
      ? (routes.data ?? [])
          .filter((x) => x.isActive)
          .map((x) => ({
            value: String(x.id),
            label: localized(x.nameEn, x.nameHi, lang),
            hint: x.code,
          }))
      : (options.data ?? []).map((d) => ({ value: String(d.id), label: d.firmName, hint: d.code }));
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) => {
      setForm((f) => ({ ...f, [k]: e.target.value }));
      setError(null);
    },
  });

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card className="flex flex-col gap-4 border-primary/20 bg-gradient-to-br from-primary-soft to-surface to-40% p-5">
        <h2 className="flex items-center gap-2 text-subheading">
          <Megaphone className="size-5 text-primary" aria-hidden />
          {t('announce.title')}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('announce.titleEn')} required>
            <Input maxLength={120} {...field('titleEn')} />
          </FormField>
          <FormField label={t('announce.titleHi')} required>
            <Input lang="hi" maxLength={120} {...field('titleHi')} />
          </FormField>
          <FormField label={t('announce.bodyEn')} required>
            <Textarea rows={4} maxLength={1000} {...field('bodyEn')} />
          </FormField>
          <FormField label={t('announce.bodyHi')} required>
            <Textarea lang="hi" rows={4} maxLength={1000} {...field('bodyHi')} />
          </FormField>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-label">{t('announce.to')}</legend>
          <div className="flex flex-wrap gap-2">
            {(['ALL', 'ROUTES', 'DISTRIBUTORS'] as Target[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={target === k}
                onClick={() => {
                  setTarget(k);
                  setPicked([]);
                }}
                className={cn(
                  'rounded-full px-4 py-2 text-label font-semibold transition-colors',
                  target === k
                    ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                    : 'bg-surface text-primary-text ring-1 ring-primary/25',
                )}
              >
                {t(`announce.targets.${k}`)}
              </button>
            ))}
          </div>
          {target !== 'ALL' ? (
            <div className="flex flex-col gap-2">
              <SearchSelect
                aria-label={t(`announce.targets.${target}`)}
                value=""
                placeholder={t('announce.add')}
                options={choices.filter((c) => !picked.includes(Number(c.value)))}
                onChange={(v) => setPicked((p) => [...p, Number(v)])}
              />
              <div className="flex flex-wrap gap-2">
                {picked.map((id) => (
                  <Badge key={id} tone="info">
                    {choices.find((c) => Number(c.value) === id)?.label}
                    <button
                      type="button"
                      className="ml-1"
                      aria-label={t('announce.remove')}
                      onClick={() => setPicked((p) => p.filter((x) => x !== id))}
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}
        </fieldset>
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button
            loading={send.isPending}
            onClick={() => {
              if (
                Object.values(form).some((v) => !v.trim()) ||
                (target !== 'ALL' && picked.length === 0)
              ) {
                setError(t('announce.missing'));
                return;
              }
              send.mutate();
            }}
          >
            <Send aria-hidden />
            {t('announce.send')}
          </Button>
        </div>
      </Card>
      <Card className="flex flex-col gap-3 p-5">
        <h2 className="text-subheading">{t('announce.history')}</h2>
        {(history.data?.data ?? []).length === 0 ? (
          <p className="text-sm text-text-muted">{t('announce.none')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {history.data!.data.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-3">
                <p className="font-semibold">{localized(a.titleEn, a.titleHi, lang)}</p>
                <p className="text-caption text-text-muted">
                  {a.targetKind === 'ALL' ? t('announce.targets.ALL') : a.targetNames.join(', ')} ·{' '}
                  {t('announce.recipients', { count: a.recipientCount })}
                </p>
                <p className="text-caption text-text-muted">
                  {a.sentByName} · <TimeText value={a.createdAt} withDate />
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
