import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbArrowLeft as ArrowLeft,
  TbArrowRight as ArrowRight,
  TbCheck as Check,
  TbMoon as Moon,
  TbZoomQuestion as PackageSearch,
  TbPencil as Pencil,
  TbSearch as Search,
  TbShoppingCart as ShoppingCart,
  TbSunrise as Sunrise,
  TbTrash as Trash2,
  TbTruckDelivery as TruckDelivery,
} from 'react-icons/tb';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { CatalogueItem, OrderSlots, PriceChangedDetails } from '@dms/contracts';
import { fromPaise, lineTotal, sumPaise, toPaise } from '@dms/domain';
import { formatBusinessDate, formatCountdown, formatMoney, formatTime, localized } from '@dms/i18n';
import { OrderWindowBanner } from '@/components/common/order-window';
import { ConfirmDialog } from '@/components/common/forms';
import { Money, NumberText } from '@/components/common/format';
import { CartBar, ProductPicture, ProductRow, withPack } from '@/components/common/ordering';
import { CrateQuantityInput, useCrateText } from '@/components/common/crate-quantity';
import { QuantityStepper } from '@/components/common/quantity-stepper';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@/components/ui/primitives';
import { masters, orders } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';
import { cartLines, useCart, type CartSlot } from '@/stores/cart';
import { useCycleName } from '../orders/shared';

const STEPS = ['products', 'cart', 'review'] as const;
type Step = (typeof STEPS)[number];

/**
 * New order (`/app/orders/new`) and change order (`/app/orders/:id/edit`) in
 * three steps: choose the delivery and add products to the cart, check the
 * cart, review and place (FR-CAT-01..08, FR-ORD-01..09, FR-ORD-11).
 */
export function OrderingPage() {
  const { id } = useParams();
  const editingId = id ? Number(id) : null;
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const userId = useAuth((s) => s.principal?.userId ?? 0);
  const cart = useCart();
  const [params, setParams] = useSearchParams();
  const stepParam = params.get('step');
  const step: Step = stepParam === 'cart' || stepParam === 'review' ? stepParam : 'products';

  const goTo = (next: Step) => {
    setParams(
      (p) => {
        const copy = new URLSearchParams(p);
        if (next === 'products') copy.delete('step');
        else copy.set('step', next);
        return copy;
      },
      { replace: false },
    );
    window.scrollTo({ top: 0 });
  };

  useEffect(() => cart.claim(userId), [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Changing an order: load it into the cart once.
  const existing = useQuery({
    queryKey: ['orders', 'detail', editingId],
    queryFn: ({ signal }) => orders.get(editingId!, signal),
    enabled: editingId !== null,
  });
  useEffect(() => {
    const o = existing.data;
    if (!o || cart.editing?.orderId === o.id) return;
    cart.load(
      { cycle: o.deliveryCycle.code, date: o.deliveryDate, routeId: o.route.id },
      o.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
      { orderId: o.id, version: o.version, orderNumber: o.orderNumber },
    );
  }, [existing.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new order must not inherit an order being edited.
  useEffect(() => {
    if (editingId === null && cart.editing) cart.clear();
  }, [editingId]); // eslint-disable-line react-hooks/exhaustive-deps

  const slots = useQuery({
    queryKey: ['orders', 'slots'],
    queryFn: ({ signal }) => orders.slots(signal),
  });

  if (editingId !== null && (existing.isPending || cart.editing?.orderId !== editingId)) {
    return existing.isError ? (
      <ErrorState onRetry={() => void existing.refetch()} />
    ) : (
      <Skeleton className="h-96" />
    );
  }
  if (slots.isError) return <ErrorState onRetry={() => void slots.refetch()} />;
  if (slots.isPending) return <Skeleton className="h-96" />;

  const lineCount = Object.keys(cart.lines).length;
  // D-14: a new order waits until earlier deliveries are accepted (changing an order does not).
  const waiting = editingId ? [] : slots.data.awaitingAcceptance;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to={editingId ? `/app/orders/${editingId}` : '/app'}>
            <ArrowLeft aria-hidden />
            {editingId ? t('ordering.backToOrder') : t('ordering.backHome')}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={
          editingId
            ? t('ordering.editTitle', { number: cart.editing?.orderNumber ?? '' })
            : t('ordering.title')
        }
        description={t('ordering.hint')}
      />
      {/* DEC-057: the live window; when it opens or closes the slots are fetched again. */}
      <OrderWindowBanner window={slots.data.window} onClosed={() => void slots.refetch()} />
      {waiting.length ? (
        <AcceptFirst waiting={waiting} />
      ) : (
        <>
          <OrderSteps step={step} canAdvance={lineCount > 0 && !!cart.slot} onSelect={goTo} />
          {step === 'products' ? (
            editingId ? (
              <EditingBanner />
            ) : (
              <SlotPicker slots={slots.data} preferredCycle={params.get('cycle')} />
            )
          ) : null}
          {cart.slot ? <OrderFlow slots={slots.data} step={step} goTo={goTo} /> : null}
        </>
      )}
    </div>
  );
}

/** D-14: deliveries to accept before a new order, each with Accept and View. */
function AcceptFirst({ waiting }: { waiting: OrderSlots['awaitingAcceptance'] }) {
  const { t } = useTranslation(['orders', 'common']);
  const lang = useLanguage();
  const cycleName = useCycleName();
  const queryClient = useQueryClient();
  const accept = useMutation({
    mutationFn: (id: number) => orders.accept(id),
    onSuccess: (o) => {
      toast.success(t('acceptance.accepted', { number: o.orderNumber }));
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: showApiError,
  });
  return (
    <Card className="flex flex-col gap-4 border-accent/40 bg-gradient-to-br from-accent-soft to-surface p-5">
      <div className="flex items-start gap-4">
        <span
          className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-surface text-warning ring-1 ring-accent/40"
          aria-hidden
        >
          <TruckDelivery className="size-6" />
        </span>
        <div>
          <h2 className="text-subheading text-text">
            {t('acceptance.blockTitle', { count: waiting.length })}
          </h2>
          <p className="mt-1 text-sm text-text-muted">{t('acceptance.blockBody')}</p>
        </div>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {waiting.map((w) => (
          <li key={w.orderId} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className="min-w-[12rem] flex-1">
              <span className="block font-semibold tabular">{w.orderNumber}</span>
              <span className="block text-caption text-text-muted">
                {t('acceptance.deliveredFor', {
                  date: formatBusinessDate(w.deliveryDate, lang),
                  cycle: cycleName(w.cycleCode),
                })}
              </span>
              {w.vehicles.length ? (
                // DEC-071: the vehicles it came on; View opens each one's goods and slip.
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {w.vehicles.map((v) => (
                    <Badge key={v.slipNumber} tone="info" className="tabular">
                      {v.vehicleNo} · {v.slipNumber}
                    </Badge>
                  ))}
                </span>
              ) : null}
            </span>
            <Button asChild variant="ghost" size="sm">
              <Link to={`/app/orders/${w.orderId}`}>
                {w.vehicles.length ? t('acceptance.viewSlips') : t('acceptance.view')}
              </Link>
            </Button>
            <Button
              loading={accept.isPending && accept.variables === w.orderId}
              onClick={() => accept.mutate(w.orderId)}
            >
              <Check aria-hidden />
              {t('acceptance.accept')}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Products → Cart → Review. Later steps open once the cart has something in it. */
function OrderSteps({
  step,
  canAdvance,
  onSelect,
}: {
  step: Step;
  canAdvance: boolean;
  onSelect: (step: Step) => void;
}) {
  const { t } = useTranslation('portal');
  const current = STEPS.indexOf(step);
  return (
    <nav aria-label={t('ordering.stepsLabel')}>
      <ol className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-surface p-2 shadow-sm">
        {STEPS.map((s, i) => {
          const done = i < current;
          const active = i === current;
          const enabled = i === 0 || canAdvance;
          return (
            <li key={s}>
              <button
                type="button"
                disabled={!enabled || active}
                aria-current={active ? 'step' : undefined}
                onClick={() => onSelect(s)}
                className={cn(
                  'flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors disabled:cursor-default',
                  active
                    ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                    : done
                      ? 'bg-primary-soft text-primary-text hover:bg-primary-soft-hover'
                      : 'text-text-muted enabled:hover:bg-surface-muted disabled:opacity-60',
                )}
              >
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full text-caption tabular',
                    active
                      ? 'bg-surface text-primary-text'
                      : done
                        ? 'bg-primary text-text-on-primary'
                        : 'bg-surface-muted text-text-muted ring-1 ring-border',
                  )}
                  aria-hidden
                >
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                <span className="truncate">{t(`ordering.steps.${s}`)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function EditingBanner() {
  const { t } = useTranslation('portal');
  const lang = useLanguage();
  const cycleName = useCycleName();
  const slot = useCart((s) => s.slot)!;
  return (
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-1 bg-gradient-to-br from-primary-soft to-surface p-4 text-sm">
      <span>
        <span className="text-text-muted">{t('ordering.cycle')} </span>
        <span className="font-semibold">{cycleName(slot.cycle)}</span>
      </span>
      <span>
        <span className="text-text-muted">{t('ordering.delivery')} </span>
        <span className="font-semibold">{formatBusinessDate(slot.date, lang, 'long')}</span>
      </span>
    </Card>
  );
}

/** Cycle cards with the open date and cutoff, plus the route (FR-ORD-02..04). */
function SlotPicker({
  slots,
  preferredCycle,
}: {
  slots: OrderSlots;
  preferredCycle: string | null;
}) {
  const { t } = useTranslation(['portal', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const cart = useCart();
  const primary = slots.routes.find((x) => x.isPrimary) ?? slots.routes[0];
  const routeId = cart.slot?.routeId ?? primary?.id ?? 0;
  const now = new Date();

  // Pick the requested or first open cycle automatically.
  useEffect(() => {
    if (
      cart.slot &&
      slots.cycles.some(
        (c) =>
          c.code === cart.slot!.cycle && c.dates.some((d) => d.deliveryDate === cart.slot!.date),
      )
    )
      return;
    const choice =
      slots.cycles.find((c) => c.code === preferredCycle && c.dates.length) ??
      slots.cycles.find(
        (c) => c.dates.length && !c.dates[0]!.existingOrders.some((o) => o.routeId === routeId),
      );
    if (choice) cart.setSlot({ cycle: choice.code, date: choice.dates[0]!.deliveryDate, routeId });
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <div className={cn('grid gap-3', slots.cycles.length > 1 && 'sm:grid-cols-2')}>
        {slots.cycles.map((c) => {
          const date = c.dates[0];
          const selected = cart.slot?.cycle === c.code;
          const existing = date?.existingOrders.find((o) => o.routeId === routeId);
          const Icon = c.code === 'PM' ? Moon : Sunrise;
          return (
            <button
              key={c.code}
              type="button"
              disabled={!date}
              aria-pressed={selected}
              onClick={() => {
                if (!date) return;
                if (existing) {
                  navigate(`/app/orders/${existing.orderId}`);
                  return;
                }
                cart.setSlot({ cycle: c.code, date: date.deliveryDate, routeId });
              }}
              className={cn(
                'flex items-center gap-4 rounded-xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                selected
                  ? 'border-primary bg-gradient-to-br from-primary-soft to-surface ring-2 ring-primary/25'
                  : 'border-border bg-surface hover:border-primary/50',
              )}
            >
              <span
                className={cn(
                  'flex size-12 shrink-0 items-center justify-center rounded-xl text-text-on-primary shadow-sm',
                  c.code === 'PM'
                    ? 'bg-gradient-to-br from-primary-accent to-primary'
                    : 'bg-gradient-to-br from-warning to-warning-text',
                )}
                aria-hidden
              >
                <Icon className="size-6" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-subheading text-text">
                  {localized(c.nameEn, c.nameHi, lang)}
                </span>
                {date ? (
                  <>
                    <span className="block text-sm text-text-muted">
                      {t('ordering.deliveryOn', {
                        date: formatBusinessDate(date.deliveryDate, lang, 'long'),
                      })}
                    </span>
                    <span className="block text-caption font-semibold text-warning-text">
                      {t('ordering.orderBy', {
                        time: formatTime(date.cutoffAt, lang),
                        left: formatCountdown(date.cutoffAt, now, lang) ?? '',
                      })}
                    </span>
                  </>
                ) : (
                  <span className="block text-sm text-text-muted">{t('ordering.closed')}</span>
                )}
              </span>
              {existing ? <Badge tone="info">{t('ordering.alreadyPlaced')}</Badge> : null}
            </button>
          );
        })}
      </div>
      {slots.routes.length > 1 && cart.slot ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-label text-text">{t('ordering.route')}</span>
          <Select
            value={String(routeId)}
            onValueChange={(v) => cart.setSlot({ ...cart.slot!, routeId: Number(v) })}
          >
            <SelectTrigger
              variant="tinted"
              className="w-full sm:w-64"
              aria-label={t('ordering.route')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {slots.routes.map((tr) => (
                <SelectItem key={tr.id} value={String(tr.id)}>
                  {tr.name}
                  {tr.isPrimary ? ` · ${t('ordering.primary')}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}

type CartLine = { productId: number; quantity: number };

/** Category id → icon key, for product pictures when there is no photo. */
function useCategoryIcons() {
  const categories = useQuery({
    queryKey: ['masters', 'categories'],
    queryFn: ({ signal }) => masters.categories.list(signal),
  });
  return new Map((categories.data ?? []).map((c) => [c.id, c.iconKey]));
}

/** The catalogue, cart and review steps, sharing one catalogue query and one submit. */
function OrderFlow({
  slots,
  step,
  goTo,
}: {
  slots: OrderSlots;
  step: Step;
  goTo: (step: Step) => void;
}) {
  const { t } = useTranslation(['portal', 'orders', 'common', 'errors']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const cart = useCart();
  const slot = cart.slot!;
  const [priceChanges, setPriceChanges] = useState<PriceChangedDetails | null>(null);
  const [slotTaken, setSlotTaken] = useState<{ orderId: number } | null>(null);
  const idempotencyKey = useRef(crypto.randomUUID());

  const catalogue = useQuery({
    queryKey: ['catalogue', slot.routeId],
    queryFn: ({ signal }) => orders.catalogue(slot.routeId, signal),
  });

  const items = useMemo(() => catalogue.data?.items ?? [], [catalogue.data]);
  const byId = useMemo(() => new Map(items.map((i) => [i.productId, i])), [items]);
  const lines = cartLines(cart.lines).filter((l) => byId.has(l.productId));
  // FR-CAT-08: the total is always the sum of price × quantity, never stored.
  const total = fromPaise(
    sumPaise(lines.map((l) => lineTotal(l.quantity, toPaise(byId.get(l.productId)!.price)))),
  );

  // Review needs something to review.
  useEffect(() => {
    if (step === 'review' && catalogue.data && lines.length === 0) goTo('cart');
  }, [step, catalogue.data, lines.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = useMutation({
    mutationFn: async (asDraft: boolean) => {
      const version = catalogue.data!.priceListVersion;
      if (cart.editing) {
        return orders.update(cart.editing.orderId, {
          version: cart.editing.version,
          priceListVersion: version,
          lines,
        });
      }
      return orders.create(
        {
          deliveryCycle: slot.cycle,
          deliveryDate: slot.date,
          routeId: slot.routeId,
          priceListVersion: version,
          lines,
          asDraft,
        },
        idempotencyKey.current,
      );
    },
    onSuccess: (order) => {
      idempotencyKey.current = crypto.randomUUID();
      const wasEditing = !!cart.editing;
      cart.clear();
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (order.status === 'DRAFT') {
        toast.success(t('ordering.draftSaved'));
        navigate(`/app/orders/${order.id}`);
      } else if (wasEditing) {
        toast.success(t('ordering.changesSaved', { number: order.orderNumber }));
        navigate(`/app/orders/${order.id}`);
      } else {
        navigate(`/app/orders/${order.id}/placed`);
      }
    },
    onError: (e) => {
      if (isApiError(e, 'PRICE_CHANGED')) {
        setPriceChanges(e.details as unknown as PriceChangedDetails);
        void catalogue.refetch();
        return;
      }
      if (isApiError(e, 'DELIVERY_NOT_ACCEPTED')) {
        toast.error(t(`errors:${e.code}`));
        void queryClient.invalidateQueries({ queryKey: ['orders', 'slots'] });
        return;
      }
      if (isApiError(e, 'ORDER_SLOT_TAKEN')) {
        setSlotTaken({ orderId: Number(e.details.orderId) });
        return;
      }
      if (isApiError(e, 'CUTOFF_PASSED') || isApiError(e, 'DELIVERY_DATE_NOT_ALLOWED')) {
        toast.error(t(`errors:${e.code}`));
        void queryClient.invalidateQueries({ queryKey: ['orders', 'slots'] });
        goTo('products');
        return;
      }
      if (isApiError(e, 'PRODUCT_UNAVAILABLE')) {
        const ids = (e.details.productIds as number[] | undefined) ?? [];
        ids.forEach((pid) => cart.setQuantity(pid, 0));
        toast.error(t('ordering.removedUnavailable', { count: ids.length }));
        void catalogue.refetch();
        goTo('cart');
        return;
      }
      showApiError(e);
    },
  });

  const productName = (pid: number) => {
    const i = byId.get(pid);
    return i
      ? `${localized(i.nameEn, i.nameHi, lang)} ${i.packLabel.split(' · ')[0]}`
      : String(pid);
  };

  if (catalogue.isError) return <ErrorState onRetry={() => void catalogue.refetch()} />;

  return (
    <>
      {step === 'products' ? (
        <ProductsStep
          items={items}
          loading={catalogue.isPending}
          lineCount={lines.length}
          total={total}
          onViewCart={() => goTo('cart')}
        />
      ) : step === 'cart' ? (
        <CartStep
          lines={lines}
          byId={byId}
          total={total}
          loading={catalogue.isPending}
          onAddMore={() => goTo('products')}
          onContinue={() => goTo('review')}
        />
      ) : (
        <ReviewStep
          slot={slot}
          slots={slots}
          lines={lines}
          byId={byId}
          total={total}
          editing={!!cart.editing}
          loading={submit.isPending}
          onEdit={() => goTo('cart')}
          onSubmit={(asDraft) => submit.mutate(asDraft)}
        />
      )}

      <Dialog open={priceChanges !== null} onOpenChange={(o) => !o && setPriceChanges(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('orders:priceChanged.title')}</DialogTitle>
            <DialogDescription>{t('orders:priceChanged.body')}</DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-2">
            {priceChanges?.changes.map((c) => (
              <li
                key={c.productId}
                className="flex items-center justify-between gap-3 rounded-md bg-warning-soft/60 px-3 py-2 text-sm"
              >
                <span className="font-semibold">{productName(c.productId)}</span>
                <span className="tabular">
                  <span className="text-text-muted line-through">
                    {formatMoney(c.oldPrice, lang)}
                  </span>{' '}
                  → <span className="font-semibold">{formatMoney(c.newPrice, lang)}</span>
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPriceChanges(null)}>
              {t('ordering.reviewAgain')}
            </Button>
            <Button
              loading={submit.isPending || catalogue.isFetching}
              onClick={async () => {
                // Submit against the refreshed catalogue so the new version is sent.
                await catalogue.refetch();
                setPriceChanges(null);
                submit.mutate(false);
              }}
            >
              {t('ordering.acceptPrices')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={slotTaken !== null}
        onOpenChange={(o) => !o && setSlotTaken(null)}
        title={t('ordering.slotTakenTitle')}
        description={t('ordering.slotTakenBody')}
        confirmLabel={t('ordering.openExisting')}
        destructive={false}
        onConfirm={() => slotTaken && navigate(`/app/orders/${slotTaken.orderId}`)}
      />
    </>
  );
}

/** Step 1: search and filter the catalogue, Add to cart per product. */
function ProductsStep({
  items,
  loading,
  lineCount,
  total,
  onViewCart,
}: {
  items: CatalogueItem[];
  loading: boolean;
  lineCount: number;
  total: string;
  onViewCart: () => void;
}) {
  const { t } = useTranslation(['portal', 'common']);
  const lang = useLanguage();
  const cart = useCart();
  const [category, setCategory] = useState<number | 'all'>('all');
  const [q, setQ] = useState('');
  const categories = useQuery({
    queryKey: ['masters', 'categories'],
    queryFn: ({ signal }) => masters.categories.list(signal),
  });

  const needle = q.trim().toLowerCase();
  const visible = items.filter(
    (i) =>
      (category === 'all' || i.categoryId === category) &&
      (needle.length < 1 ||
        i.nameEn.toLowerCase().includes(needle) ||
        (i.nameHi ?? '').includes(q.trim()) ||
        i.sku.toLowerCase().includes(needle)),
  );
  const iconOf = new Map((categories.data ?? []).map((c) => [c.id, c.iconKey]));
  const usedCategories = (categories.data ?? []).filter(
    (c) => c.isActive && items.some((i) => i.categoryId === c.id),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('ordering.search')}
            aria-label={t('ordering.search')}
            className="pl-9"
          />
        </div>
        <div
          className="flex gap-2 overflow-x-auto pb-1"
          role="group"
          aria-label={t('ordering.categories')}
        >
          {[
            { id: 'all' as const, label: t('ordering.all') },
            ...usedCategories.map((c) => ({
              id: c.id,
              label: localized(c.nameEn, c.nameHi, lang),
            })),
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
              className={cn(
                'shrink-0 rounded-full px-4 py-2 text-label font-semibold transition-colors',
                category === c.id
                  ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                  : 'bg-surface text-primary-text ring-1 ring-primary/25 hover:ring-primary/50',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState icon={PackageSearch} title={t('ordering.noProducts')} />
        ) : (
          visible.map((i) => (
            <ProductRow
              key={i.productId}
              nameEn={i.nameEn}
              nameHi={i.nameHi}
              packLabel={i.packLabel}
              price={i.price}
              mrp={i.mrp}
              imageUrl={i.imageUrl}
              rule={i}
              isAvailable={i.isAvailable}
              unavailableReason={
                localized(i.unavailableReasonEn ?? '', i.unavailableReasonHi, lang) || null
              }
              quantity={cart.lines[i.productId] ?? 0}
              onQuantityChange={(qty) => cart.setQuantity(i.productId, qty)}
              unitsPerCrate={i.unitsPerCrate}
              iconKey={iconOf.get(i.categoryId)}
            />
          ))
        )}
      </Card>

      <CartBar lineCount={lineCount} total={total} onOpen={onViewCart} />
    </div>
  );
}

/** Step 2: change quantities or remove lines. */
function CartStep({
  lines,
  byId,
  total,
  loading,
  onAddMore,
  onContinue,
}: {
  lines: CartLine[];
  byId: Map<number, CatalogueItem>;
  total: string;
  loading: boolean;
  onAddMore: () => void;
  onContinue: () => void;
}) {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const lang = useLanguage();
  const iconOf = useCategoryIcons();
  const cart = useCart();
  const [clearing, setClearing] = useState(false);
  const quantity = lines.reduce((s, l) => s + l.quantity, 0);

  return (
    <Card>
      <CardHeader className="flex-wrap">
        <div className="min-w-0">
          <CardTitle>{t('ordering.cartTitle')}</CardTitle>
          <p className="mt-1 text-sm text-text-muted">{t('ordering.cartHint')}</p>
        </div>
        {lines.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => setClearing(true)}>
            <Trash2 aria-hidden />
            {t('orders:cart.clear')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {loading ? (
          <Skeleton className="h-40" />
        ) : lines.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title={t('orders:cart.empty')}
            description={t('orders:cart.emptyHint')}
            action={<Button onClick={onAddMore}>{t('ordering.addMore')}</Button>}
          />
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {lines.map((l) => {
                const i = byId.get(l.productId)!;
                const name = localized(i.nameEn, i.nameHi, lang);
                const label = withPack(name, i.packLabel);
                return (
                  <li key={l.productId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    {/* Picture and name take their own line on narrow screens. */}
                    <div className="flex min-w-[14rem] flex-1 items-center gap-3">
                      <ProductPicture imageUrl={i.imageUrl} iconKey={iconOf.get(i.categoryId)} />
                      <div className="min-w-0">
                        <p className="font-semibold">{name}</p>
                        <p className="text-caption text-text-muted">
                          {localized(i.packLabel, i.packLabelHi, lang)} · <Money value={i.price} />
                        </p>
                      </div>
                    </div>
                    {i.unitsPerCrate ? (
                      <CrateQuantityInput
                        value={l.quantity}
                        onChange={(q) => cart.setQuantity(l.productId, q)}
                        unitsPerCrate={i.unitsPerCrate}
                        rule={i}
                        name={label}
                      />
                    ) : (
                      <QuantityStepper
                        value={l.quantity}
                        onChange={(q) => cart.setQuantity(l.productId, q)}
                        rule={i}
                        name={label}
                      />
                    )}
                    <Money
                      value={fromPaise(lineTotal(l.quantity, toPaise(i.price)))}
                      className="w-24 text-right font-semibold"
                    />
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('ordering.remove', { name: label })}
                      onClick={() => cart.setQuantity(l.productId, 0)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                );
              })}
            </ul>
            <Totals lineCount={lines.length} quantity={quantity} total={total} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Button variant="outline" onClick={onAddMore}>
                <ArrowLeft aria-hidden />
                {t('ordering.addMore')}
              </Button>
              <Button onClick={onContinue}>
                {t('ordering.continueReview')}
                <ArrowRight aria-hidden />
              </Button>
            </div>
          </>
        )}
        <ConfirmDialog
          open={clearing}
          onOpenChange={setClearing}
          title={t('orders:cart.clearConfirm')}
          confirmLabel={t('orders:cart.clear')}
          onConfirm={() => {
            for (const l of lines) cart.setQuantity(l.productId, 0);
            setClearing(false);
          }}
        />
      </CardContent>
    </Card>
  );
}

function Totals({
  lineCount,
  quantity,
  total,
}: {
  lineCount: number;
  quantity: number;
  total: string;
}) {
  const { t } = useTranslation(['portal', 'common']);
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-gradient-to-r from-primary-soft to-surface px-4 py-3 ring-1 ring-primary-soft-hover">
      <span className="text-sm">
        {t('common:units.items', { count: lineCount })} ·{' '}
        {t('ordering.totalQuantity', { count: quantity })}
      </span>
      <span className="text-right">
        <span className="block text-caption text-text-muted">{t('ordering.orderValue')}</span>
        <Money value={total} className="text-subheading" />
      </span>
    </div>
  );
}

/** Step 3: delivery, products and value, read-only, then place. */
function ReviewStep({
  slot,
  slots,
  lines,
  byId,
  total,
  editing,
  loading,
  onEdit,
  onSubmit,
}: {
  slot: CartSlot;
  slots: OrderSlots;
  lines: CartLine[];
  byId: Map<number, CatalogueItem>;
  total: string;
  editing: boolean;
  loading: boolean;
  onEdit: () => void;
  onSubmit: (asDraft: boolean) => void;
}) {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const lang = useLanguage();
  const iconOf = useCategoryIcons();
  const cycleName = useCycleName();
  const cutoff = slots.cycles
    .find((c) => c.code === slot.cycle)
    ?.dates.find((d) => d.deliveryDate === slot.date)?.cutoffAt;
  const route = slots.routes.find((x) => x.id === slot.routeId);
  const quantity = lines.reduce((s, l) => s + l.quantity, 0);
  const crateText = useCrateText();

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader className="flex-wrap">
          <div className="min-w-0">
            <CardTitle>{t('ordering.reviewTitle')}</CardTitle>
            <p className="mt-1 text-sm text-text-muted">{t('ordering.reviewHint')}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={onEdit}>
            <Pencil aria-hidden />
            {t('ordering.editCart')}
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('ordering.products')}</caption>
              <thead className="bg-surface-muted text-label text-text-neutral">
                <tr>
                  <th scope="col" className="px-4 py-2 text-left">
                    {t('detail.product')}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right">
                    {t('detail.quantity')}
                  </th>
                  <th scope="col" className="hidden px-4 py-2 text-right sm:table-cell">
                    {t('detail.unitPrice')}
                  </th>
                  <th scope="col" className="px-4 py-2 text-right">
                    {t('detail.lineTotal')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const i = byId.get(l.productId)!;
                  return (
                    <tr key={l.productId} className="border-t border-border">
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-3">
                          <ProductPicture
                            imageUrl={i.imageUrl}
                            iconKey={iconOf.get(i.categoryId)}
                            size="sm"
                          />
                          <span className="min-w-0">
                            <span className="block font-semibold">
                              {localized(i.nameEn, i.nameHi, lang)}
                            </span>
                            <span className="block text-caption text-text-muted">
                              {localized(i.packLabel, i.packLabelHi, lang)}
                            </span>
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular">
                        <NumberText value={l.quantity} />
                        {i.unitsPerCrate ? (
                          <span className="block text-caption text-primary-text">
                            {crateText(l.quantity, i.unitsPerCrate)}
                          </span>
                        ) : null}
                      </td>
                      <td className="hidden px-4 py-2.5 text-right sm:table-cell">
                        <Money value={i.price} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold">
                        <Money value={fromPaise(lineTotal(l.quantity, toPaise(i.price)))} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>{t('ordering.deliveryDetails')}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-muted">{t('ordering.cycle')}</dt>
              <dd className="font-semibold">{cycleName(slot.cycle)}</dd>
              <dt className="text-text-muted">{t('ordering.delivery')}</dt>
              <dd className="font-semibold">{formatBusinessDate(slot.date, lang, 'long')}</dd>
              <dt className="text-text-muted">{t('ordering.route')}</dt>
              <dd className="font-semibold">{route?.name}</dd>
            </dl>
            {cutoff ? (
              <p className="mt-3 rounded-md bg-accent-soft px-3 py-2 text-caption font-semibold text-warning-text">
                {t('orders:cart.editableUntil', {
                  time: `${formatTime(cutoff, lang)}, ${formatBusinessDate(cutoff.slice(0, 10), lang)}`,
                })}
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Totals lineCount={lines.length} quantity={quantity} total={total} />
        <p className="text-caption text-text-muted">{t('ordering.priceNote')}</p>
        <div className="flex flex-col gap-2">
          <Button
            size="lg"
            disabled={lines.length === 0}
            loading={loading}
            onClick={() => onSubmit(false)}
          >
            <Check aria-hidden />
            {editing ? t('ordering.saveChanges') : t('ordering.placeOrder')}
          </Button>
          {editing ? null : (
            <Button
              variant="outline"
              disabled={lines.length === 0}
              loading={loading}
              onClick={() => onSubmit(true)}
            >
              {t('ordering.saveDraft')}
            </Button>
          )}
          <Button variant="ghost" onClick={onEdit}>
            <ArrowLeft aria-hidden />
            {t('ordering.backToCart')}
          </Button>
        </div>
      </div>
    </div>
  );
}
