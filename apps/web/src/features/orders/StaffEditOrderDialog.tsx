import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TbPlus as Plus, TbTrash as Trash2 } from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CatalogueItem, OrderDetail } from '@dms/contracts';
import { fromPaise, lineTotal, sumPaise, toPaise, type QuantityRule } from '@dms/domain';
import { formatMoney, localized } from '@dms/i18n';
import { CrateQuantityInput, useCrateText } from '@/components/common/crate-quantity';
import { Money, NumberText } from '@/components/common/format';
import { FormField } from '@/components/common/forms';
import { QuantityStepper } from '@/components/common/quantity-stepper';
import { SearchSelect } from '@/components/common/search-select';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge } from '@/components/ui/primitives';
import { orders } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const ONE: QuantityRule = { minOrderQty: 1, orderMultiple: 1 };

/** One row of the dialog: a line already on the order, or a product staff added. */
interface Row {
  productId: number;
  name: string;
  /** What the order had; 0 for an added product. */
  ordered: number;
  next: number;
  /** GST-inclusive price per piece the order will be saved at (today's price). */
  price: string;
  /** The price on the order when it differs from today's. */
  orderedPrice: string | null;
  unitsPerCrate: number | null;
  rule: QuantityRule;
  added: boolean;
}

/**
 * Staff change what a distributor ordered (Q-28, DEC-060, DEC-062). Lines can
 * be lowered, raised or removed (0), and products the distributor can order
 * can be added. The order is saved at the distributor's prices today, so the
 * preview uses those. On a paid order the dialog previews the money: a lower
 * value is credited to the distributor's account, a higher one leaves a
 * balance that staff can then show as a QR.
 */
export function StaffEditOrderDialog({
  order,
  onClose,
}: {
  order: OrderDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation(['adminOrders', 'common']);
  const lang = useLanguage();
  const crateText = useCrateText();
  const queryClient = useQueryClient();
  // The distributor's catalogue on this order's route: prices and quantity rules today.
  const catalogue = useQuery({
    queryKey: ['orders', 'catalogue', order.id],
    queryFn: ({ signal }) => orders.catalogueForOrder(order.id, signal),
  });
  const itemOf = (productId: number): CatalogueItem | undefined =>
    catalogue.data?.items.find((i) => i.productId === productId);

  const [qty, setQty] = useState<Record<number, number>>(() =>
    Object.fromEntries(order.lines.map((l) => [l.productId, l.quantity])),
  );
  /** Products added in this dialog, in the order they were added. */
  const [added, setAdded] = useState<number[]>([]);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const afterCutoff = Date.parse(order.editableUntil) <= Date.now();

  const rows: Row[] = [
    ...order.lines.map((l) => {
      const item = itemOf(l.productId);
      const price = item?.price ?? l.unitPrice;
      return {
        productId: l.productId,
        name: `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`,
        ordered: l.quantity,
        next: qty[l.productId] ?? 0,
        price,
        orderedPrice: toPaise(price) !== toPaise(l.unitPrice) ? l.unitPrice : null,
        unitsPerCrate: l.unitsPerCrate,
        rule: item ? { minOrderQty: item.minOrderQty, orderMultiple: item.orderMultiple } : ONE,
        added: false,
      };
    }),
    ...added.flatMap((productId) => {
      const item = itemOf(productId);
      if (!item) return [];
      return [
        {
          productId,
          name: `${localized(item.nameEn, item.nameHi, lang)} ${item.packLabel}`,
          ordered: 0,
          next: qty[productId] ?? 0,
          price: item.price,
          orderedPrice: null,
          unitsPerCrate: item.unitsPerCrate,
          rule: { minOrderQty: item.minOrderQty, orderMultiple: item.orderMultiple },
          added: true,
        },
      ];
    }),
  ];
  const kept = rows.filter((r) => r.next > 0);
  const changed = rows.some((r) => r.next !== r.ordered);
  const valueNow = toPaise(order.grandTotal);
  const valueNew = sumPaise(kept.map((r) => lineTotal(r.next, toPaise(r.price))));
  const paid = order.payment ? toPaise(order.payment.paid) : 0;
  const credit = paid > 0 && valueNew < paid ? paid - valueNew : 0;
  const balance = paid > 0 && valueNew > paid ? valueNew - paid : 0;

  // Products that can be added: orderable now and not on the order yet.
  const addable = (catalogue.data?.items ?? []).filter(
    (i) => i.isAvailable && !rows.some((r) => r.productId === i.productId),
  );
  const add = (value: string) => {
    const item = itemOf(Number(value));
    if (!item) return;
    // Start at one crate, or the product's smallest allowed quantity.
    const first = item.unitsPerCrate ?? Math.max(item.minOrderQty, item.orderMultiple, 1);
    setQty((s) => ({ ...s, [item.productId]: first }));
    setAdded((a) => [...a, item.productId]);
  };
  const removeAdded = (productId: number) => {
    setAdded((a) => a.filter((x) => x !== productId));
    setQty((s) => {
      const { [productId]: _, ...rest } = s;
      return rest;
    });
  };

  const save = useMutation({
    mutationFn: () =>
      orders.update(order.id, {
        version: order.version,
        priceListVersion: catalogue.data?.priceListVersion ?? order.priceListVersion,
        lines: kept.map((r) => ({ productId: r.productId, quantity: r.next })),
        reason: reason.trim() || undefined,
      }),
    onSuccess: (o) => {
      queryClient.setQueryData(['orders', 'detail', order.id], o);
      for (const key of ['orders', 'accounts', 'dashboard'])
        void queryClient.invalidateQueries({ queryKey: [key] });
      toast.success(t('edit.saved', { number: o.orderNumber }));
      onClose();
    },
    onError: showApiError,
  });

  const submit = () => {
    if (afterCutoff && !reason.trim()) {
      setReasonError('validation.required');
      return;
    }
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      {/* Capped below the screen height so there is always room above and below. */}
      <DialogContent className="max-h-[calc(100dvh-5rem)] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('edit.title', { number: order.orderNumber })}</DialogTitle>
          <DialogDescription>{t('edit.body')}</DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted text-caption text-text-muted">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">{t('edit.product')}</th>
                <th className="px-3 py-2 text-right font-semibold">{t('edit.ordered')}</th>
                <th className="px-3 py-2 text-right font-semibold">{t('edit.newQty')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => {
                const set = (v: number) => setQty((s) => ({ ...s, [r.productId]: v }));
                return (
                  <tr
                    key={r.productId}
                    className={cn(
                      r.next === 0 && !r.added && 'bg-danger-soft/40',
                      r.added && 'bg-success-soft/40',
                    )}
                  >
                    <td className="px-3 py-2.5">
                      <span className="flex flex-wrap items-center gap-1.5 font-semibold text-text">
                        {r.name}
                        {r.added ? <Badge tone="success">{t('edit.newBadge')}</Badge> : null}
                        {r.added ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-danger-text"
                            aria-label={t('edit.removeAdded', { name: r.name })}
                            onClick={() => removeAdded(r.productId)}
                          >
                            <Trash2 aria-hidden />
                            {t('edit.remove')}
                          </Button>
                        ) : null}
                      </span>
                      <span className="text-caption text-text-muted">
                        <Money value={r.price} />
                        {r.orderedPrice ? (
                          <>
                            {' · '}
                            {t('edit.orderedAt', { price: formatMoney(r.orderedPrice, lang) })}
                          </>
                        ) : null}
                        {r.next === 0 && !r.added ? ` · ${t('edit.removed')}` : null}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular">
                      {r.added ? (
                        <span className="text-text-muted">—</span>
                      ) : (
                        <>
                          <NumberText value={r.ordered} />
                          {r.unitsPerCrate ? (
                            <span className="block text-caption text-text-muted">
                              {crateText(r.ordered, r.unitsPerCrate)}
                            </span>
                          ) : null}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex min-w-max items-center justify-end">
                        {r.unitsPerCrate ? (
                          <CrateQuantityInput
                            value={r.next}
                            onChange={set}
                            unitsPerCrate={r.unitsPerCrate}
                            rule={r.rule}
                            name={r.name}
                          />
                        ) : (
                          <QuantityStepper
                            value={r.next}
                            onChange={set}
                            rule={r.rule}
                            name={r.name}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* DEC-062: add a product the distributor can order, at their price today. */}
        <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-border-strong p-3">
          <span className="flex items-center gap-1.5 text-label font-semibold text-text">
            <Plus className="size-4 text-primary" aria-hidden />
            {t('edit.addProduct')}
          </span>
          <SearchSelect
            aria-label={t('edit.addProduct')}
            value=""
            disabled={!catalogue.data || addable.length === 0}
            placeholder={
              catalogue.isPending
                ? t('edit.loadingProducts')
                : addable.length === 0
                  ? t('edit.nothingToAdd')
                  : t('edit.chooseProduct')
            }
            onChange={add}
            options={addable.map((i) => ({
              value: String(i.productId),
              label: `${localized(i.nameEn, i.nameHi, lang)} ${i.packLabel}`,
              hint: `${i.sku} · ${formatMoney(i.price, lang)}`,
            }))}
          />
          <span className="text-caption text-text-muted">{t('edit.addHint')}</span>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-caption font-semibold text-text-muted">{t('edit.valueNow')}</dt>
            <dd className="tabular">
              <Money value={fromPaise(valueNow)} />
            </dd>
          </div>
          <div>
            <dt className="text-caption font-semibold text-text-muted">{t('edit.valueNew')}</dt>
            <dd className="font-semibold tabular">
              <Money value={fromPaise(valueNew)} />
            </dd>
          </div>
        </dl>
        {kept.length === 0 ? (
          <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-text">
            {t('edit.noLines')}
          </p>
        ) : credit > 0 ? (
          <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success-text">
            {t('edit.creditPreview', { amount: formatMoney(fromPaise(credit), lang) })}
          </p>
        ) : balance > 0 ? (
          <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-text">
            {t('edit.balancePreview', { amount: formatMoney(fromPaise(balance), lang) })}
          </p>
        ) : null}
        <FormField
          label={t('edit.reason')}
          helper={t('edit.reasonHint')}
          error={reasonError}
          required={afterCutoff}
        >
          <Textarea
            rows={2}
            className="min-h-16"
            value={reason}
            maxLength={255}
            onChange={(e) => {
              setReason(e.target.value);
              setReasonError(undefined);
            }}
          />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            disabled={!changed || kept.length === 0}
            title={!changed ? t('edit.unchanged') : undefined}
            onClick={submit}
          >
            {t('edit.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
