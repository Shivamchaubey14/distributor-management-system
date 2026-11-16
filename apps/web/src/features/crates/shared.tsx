import { useQuery } from '@tanstack/react-query';
import { TbMinus as Minus, TbPlus as Plus, TbTrash as Trash2 } from 'react-icons/tb';
import { useTranslation } from 'react-i18next';
import type { CrateBalance, CrateTxn, CrateType } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { crates } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function useCrateTypes() {
  return useQuery({ queryKey: ['crates', 'types'], queryFn: ({ signal }) => crates.types(signal) });
}

/** Crate picture (or a coloured dot) plus the crate type's name in the current language. */
export function CrateTypeName({ type, className }: { type?: CrateType; className?: string }) {
  const lang = useLanguage();
  if (!type) return null;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {type.imageUrl ? (
        <img src={type.imageUrl} alt="" className="h-7 w-11 shrink-0 object-contain" aria-hidden />
      ) : (
        <span
          className="size-3 shrink-0 rounded-full ring-1 ring-black/10"
          style={{ backgroundColor: type.colourHex ?? '#94A3B8' }}
          aria-hidden
        />
      )}
      {localized(type.nameEn, type.nameHi, lang)}
    </span>
  );
}

export interface CrateLine {
  crateTypeId: number;
  quantity: number;
}

/**
 * One row per crate type with a −/+ quantity (FR-CRT-02, FR-CRT-03). Rows
 * at zero are left out when saving. `signed` allows negative values for
 * adjustments.
 */
export function CrateLinesEditor({
  lines,
  onChange,
  signed,
  hints,
}: {
  lines: Record<number, number>;
  onChange: (lines: Record<number, number>) => void;
  signed?: boolean;
  /** Extra text under a type, e.g. the current balance. */
  hints?: Record<number, string>;
}) {
  const { t } = useTranslation('crates');
  const lang = useLanguage();
  const types = useCrateTypes();
  const set = (id: number, value: number) =>
    onChange({ ...lines, [id]: signed ? value : Math.max(0, value) });
  return (
    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
      {(types.data ?? []).map((ct) => {
        const value = lines[ct.id] ?? 0;
        const name = localized(ct.nameEn, ct.nameHi, lang);
        return (
          <li
            key={ct.id}
            className={cn(
              'flex items-center gap-3 px-3 py-2.5',
              value !== 0 && 'bg-primary-soft/50',
            )}
          >
            <span className="min-w-0 flex-1">
              <CrateTypeName type={ct} className="text-sm font-semibold" />
              {hints?.[ct.id] ? (
                <span
                  className={cn(
                    'block text-caption text-text-muted',
                    ct.imageUrl ? 'pl-[3.25rem]' : 'pl-5',
                  )}
                >
                  {hints[ct.id]}
                </span>
              ) : null}
            </span>
            <span className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t('lines.decrease', { name })}
                disabled={!signed && value <= 0}
                onClick={() => set(ct.id, value - 1)}
              >
                <Minus />
              </Button>
              <Input
                className="h-9 w-16 text-center tabular"
                inputMode="numeric"
                aria-label={t('lines.quantity', { name })}
                value={value === 0 ? '' : String(value)}
                placeholder="0"
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  const n =
                    raw === '' || raw === '-'
                      ? 0
                      : Number(raw.replace(signed ? /[^\d-]/g : /\D/g, ''));
                  if (Number.isFinite(n)) set(ct.id, Math.min(10_000, n));
                }}
              />
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={t('lines.increase', { name })}
                onClick={() => set(ct.id, value + 1)}
              >
                <Plus />
              </Button>
              {value !== 0 ? (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('lines.clear', { name })}
                  onClick={() => set(ct.id, 0)}
                >
                  <Trash2 />
                </Button>
              ) : (
                <span className="size-9" aria-hidden />
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export const linesToItems = (lines: Record<number, number>) =>
  Object.entries(lines)
    .filter(([, q]) => q !== 0)
    .map(([id, quantity]) => ({ crateTypeId: Number(id), quantity }));

/** Balance per crate type as small coloured chips. */
export function BalanceChips({ balance, types }: { balance: CrateBalance; types?: CrateType[] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {balance.balances
        .filter((b) => b.balance !== 0)
        .map((b) => {
          const type = types?.find((x) => x.id === b.crateTypeId);
          return (
            <span
              key={b.crateTypeId}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption font-semibold ring-1',
                b.balance < 0
                  ? 'bg-danger-soft text-danger-text ring-danger/30'
                  : 'bg-surface text-text ring-border',
              )}
            >
              <span
                className="size-2.5 rounded-full"
                style={{ backgroundColor: type?.colourHex ?? '#94A3B8' }}
                aria-hidden
              />
              {type?.code ?? b.crateTypeName} <span className="tabular">{b.balance}</span>
            </span>
          );
        })}
      {balance.balances.every((b) => b.balance === 0) ? (
        <span className="text-caption text-text-muted">—</span>
      ) : null}
    </span>
  );
}

const TONE: Record<CrateTxn['status'], 'info' | 'success' | 'danger' | 'neutral'> = {
  SUBMITTED: 'info',
  VERIFIED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export function CrateStatusBadge({ status }: { status: CrateTxn['status'] }) {
  const { t } = useTranslation('crates');
  return <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>;
}

/** "+3" for crates coming to the distributor, "−2" for going out, from the distributor's side. */
export function txnDirection(type: CrateTxn['txnType']): 1 | -1 | 0 {
  if (type === 'RETAILER_RETURN' || type === 'DAIRY_ISSUE') return 1;
  if (type === 'RETAILER_ISSUE' || type === 'DAIRY_RETURN') return -1;
  return 0;
}
