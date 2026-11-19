import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { TbRobot as Bot, TbUser as UserRound } from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuditLog } from '@dms/contracts';
import { addDays } from '@dms/domain';
import { DataTable } from '@/components/common/data-table';
import { DatePicker } from '@/components/common/date-picker';
import { TimeText } from '@/components/common/format';
import { FilterBar, FormField } from '@/components/common/forms';
import { PageHeader } from '@/components/common/states';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Badge } from '@/components/ui/primitives';
import { administration } from '@/lib/api';
import { i18n } from '@/lib/i18n';

const ANY = 'any';
const ENTITY_TYPES = [
  'distributor',
  'distributor_document',
  'bank_account',
  'retailer',
  'user',
  'role',
  'settings',
  'product',
  'price',
  'order',
  'routes',
  'deliveryCycles',
  'categories',
] as const;

const istStart = (date: string) => `${date}T00:00:00+05:30`;

/** Read-only audit log with filters and a before/after view (FR-ADM-10). */
export function AuditLogPage() {
  const { t } = useTranslation('administration');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('audit.title')} description={t('audit.description')} />
      <AuditTrail />
    </div>
  );
}

/** The audit table; with an entity it shows one record's history (used on detail pages). */
export function AuditTrail({ entityType, entityId }: { entityType?: string; entityId?: string }) {
  const { t } = useTranslation(['administration', 'common']);
  const fixed = entityType !== undefined;
  const [q, setQ] = useState('');
  const [type, setType] = useState(ANY);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AuditLog | null>(null);
  const query = {
    q: q.trim().length >= 2 ? q.trim() : undefined,
    entityType: entityType ?? (type === ANY ? undefined : type),
    entityId,
    from: from ? istStart(from) : undefined,
    to: to ? istStart(addDays(to, 1)) : undefined,
    page,
    pageSize: 20,
  };
  const list = useQuery({
    queryKey: ['audit', query],
    queryFn: ({ signal }) => administration.auditLogs(query, signal),
    placeholderData: keepPreviousData,
  });

  const columns: ColumnDef<AuditLog, unknown>[] = [
    {
      id: 'when',
      header: t('audit.columns.when'),
      cell: ({ row }) => <TimeText value={row.original.createdAt} withDate />,
    },
    {
      id: 'who',
      header: t('audit.columns.who'),
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-2">
          {row.original.actorType === 'SYSTEM' ? (
            <Bot className="size-4 text-text-muted" aria-hidden />
          ) : (
            <UserRound className="size-4 text-text-muted" aria-hidden />
          )}
          {row.original.actorName ?? t('audit.system')}
        </span>
      ),
    },
    {
      id: 'action',
      header: t('audit.columns.action'),
      meta: { wrap: true },
      cell: ({ row }) => <Badge tone="info">{actionLabel(row.original.action)}</Badge>,
    },
    ...(fixed
      ? []
      : [
          {
            id: 'entity',
            header: t('audit.columns.entity'),
            meta: { hideBelow: 'md' as const },
            cell: ({ row }: { row: { original: AuditLog } }) => (
              <span>
                {t(`audit.entities.${row.original.entityType}`, {
                  defaultValue: row.original.entityType,
                })}{' '}
                <span className="text-text-muted tabular">#{row.original.entityId}</span>
              </span>
            ),
          } satisfies ColumnDef<AuditLog, unknown>,
        ]),
  ];

  return (
    <div className="flex flex-col gap-4">
      {fixed ? null : (
        <FilterBar
          search={q}
          onSearch={(v) => {
            setQ(v);
            setPage(1);
          }}
          placeholder={t('audit.searchPlaceholder')}
        >
          <Select
            value={type}
            onValueChange={(v) => {
              setType(v);
              setPage(1);
            }}
          >
            <SelectTrigger
              variant="tinted"
              className="w-full sm:w-52"
              aria-label={t('audit.columns.entity')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t('audit.allEntities')}</SelectItem>
              {ENTITY_TYPES.map((e) => (
                <SelectItem key={e} value={e}>
                  {t(`audit.entities.${e}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FormField label={t('audit.from')} className="w-full sm:w-56 [&>label]:sr-only">
            <DatePicker
              variant="tinted"
              label={t('audit.from')}
              value={from}
              max={to || undefined}
              onChange={(v) => {
                setFrom(v);
                setPage(1);
              }}
              placeholder={t('audit.anyDate')}
            />
          </FormField>
          <FormField label={t('audit.to')} className="w-full sm:w-56 [&>label]:sr-only">
            <DatePicker
              variant="tinted"
              label={t('audit.to')}
              value={to}
              min={from || undefined}
              onChange={(v) => {
                setTo(v);
                setPage(1);
              }}
              placeholder={t('audit.anyDate')}
            />
          </FormField>
        </FilterBar>
      )}
      <DataTable
        columns={columns}
        data={list.data?.data ?? []}
        total={list.data?.meta.total ?? 0}
        page={page}
        pageSize={20}
        onPageChange={setPage}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => void list.refetch()}
        getRowId={(a) => String(a.id)}
        onRowClick={setOpen}
        emptyTitle={t('audit.empty')}
        caption={t('audit.title')}
        renderCard={(a) => (
          <div className="flex flex-col gap-1">
            <span className="font-semibold">{actionLabel(a.action)}</span>
            <span className="text-caption text-text-muted">
              {a.actorName ?? t('audit.system')} · <TimeText value={a.createdAt} withDate />
            </span>
          </div>
        )}
      />
      {open ? <AuditDetail entry={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** Translated action name; unknown actions show their raw code. */
function actionLabel(action: string): string {
  return i18n.t(`audit.actions.${action.replace(/\./g, '_')}`, {
    ns: 'administration',
    defaultValue: action,
  });
}

function show(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Every field that appears before or after, with changed rows highlighted. */
function AuditDetail({ entry, onClose }: { entry: AuditLog; onClose: () => void }) {
  const { t } = useTranslation('administration');
  const keys = [
    ...new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})]),
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{actionLabel(entry.action)}</DialogTitle>
          <DialogDescription>
            {entry.actorName ?? t('audit.system')} · <TimeText value={entry.createdAt} withDate /> ·{' '}
            {t(`audit.entities.${entry.entityType}`, { defaultValue: entry.entityType })} #
            {entry.entityId}
          </DialogDescription>
        </DialogHeader>
        {keys.length === 0 ? (
          <p className="text-sm text-text-muted">{t('audit.noDetails')}</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-surface-muted text-label text-text-neutral">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">
                    {t('audit.field')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-left">
                    {t('audit.before')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-left">
                    {t('audit.after')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const before = show(entry.before?.[k]);
                  const after = show(entry.after?.[k]);
                  const changed = before !== after;
                  return (
                    <tr key={k} className="border-t border-border align-top">
                      <th scope="row" className="px-3 py-2 text-left font-semibold">
                        {k}
                      </th>
                      <td
                        className={
                          changed ? 'bg-danger-soft/50 px-3 py-2 break-all' : 'px-3 py-2 break-all'
                        }
                      >
                        {before}
                      </td>
                      <td
                        className={
                          changed ? 'bg-success-soft/70 px-3 py-2 break-all' : 'px-3 py-2 break-all'
                        }
                      >
                        {after}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-caption text-text-muted tabular">
          {entry.ip ? `${entry.ip} · ` : ''}
          {entry.requestId}
        </p>
      </DialogContent>
    </Dialog>
  );
}
