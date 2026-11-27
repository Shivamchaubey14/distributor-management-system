import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { OrderSummary } from '@dms/contracts';
import { orderStatusTone, type StatusTone } from '@dms/design-tokens';
import type { CycleSlotState } from '@dms/domain';
import { Text } from '@/components/ui';
import { colors, statusTone } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Tinted pill with -700 text, as the web Badge (DESIGN_SYSTEM.md §1.2). */
export function Badge({
  tone,
  icon,
  children,
}: {
  tone: StatusTone;
  icon?: IconName;
  children: ReactNode;
}) {
  // Warnings use the Saffron orange on mobile rather than the gold, to match the brand.
  const t =
    tone === 'warning' ? { bg: colors.primarySoft, fg: colors.orangeText } : statusTone[tone];
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 6,
        backgroundColor: t.bg,
      }}
    >
      {icon ? (
        <Ionicons name={icon} size={12} color={t.fg} />
      ) : (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.fg }} />
      )}
      <Text variant="caption" weight="bold" color={t.fg} singleLine>
        {children}
      </Text>
    </View>
  );
}

/** One icon per status, as the web, so meaning never depends on colour alone. */
const STATUS_ICON: Record<CycleSlotState, IconName> = {
  NOT_PLACED: 'time-outline',
  DRAFT: 'create-outline',
  SUBMITTED: 'send-outline',
  CONFIRMED: 'checkmark-circle-outline',
  PROCESSING: 'cube-outline',
  DISPATCHED: 'car-outline',
  DELIVERED: 'checkmark-done-outline',
  CANCELLED: 'ban-outline',
  REJECTED: 'close-circle-outline',
};

export function OrderStatusBadge({ status }: { status: CycleSlotState }) {
  const { t } = useTranslation('orders');
  return (
    <Badge tone={orderStatusTone[status]} icon={STATUS_ICON[status]}>
      {t(`status.${status}`)}
    </Badge>
  );
}

const PAYMENT_TONE = { PAID: 'success', PART_PAID: 'pending', PENDING: 'danger' } as const;

/** Status, "To accept" while a dispatched or delivered order waits (D-14), and payment. */
export function OrderStateBadges({
  order,
  align = 'end',
}: {
  order: OrderSummary;
  align?: 'start' | 'end';
}) {
  const { t } = useTranslation('orders');
  const waiting =
    (order.status === 'DISPATCHED' || order.status === 'DELIVERED') && !order.acceptedAt;
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: align === 'end' ? 'flex-end' : 'flex-start',
        gap: 4,
      }}
    >
      <OrderStatusBadge status={order.status} />
      {waiting ? <Badge tone="warning">{t('acceptance.toAccept')}</Badge> : null}
      {order.payment ? (
        <Badge tone={PAYMENT_TONE[order.payment.status]}>
          {t(`payment.${order.payment.status}`)}
        </Badge>
      ) : null}
    </View>
  );
}
