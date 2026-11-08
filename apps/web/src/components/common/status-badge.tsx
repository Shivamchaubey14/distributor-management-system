import {
  TbBan as Ban,
  TbChecks as CheckCheck,
  TbCircleCheck as CircleCheck,
  TbCircleDashed as CircleDashed,
  TbClockHour3 as Clock3,
  TbFilePencil as FilePen,
  TbBoxOff as PackageOpen,
  TbSend as Send,
  TbTruck as Truck,
  TbCircleX as XCircle,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useTranslation } from 'react-i18next';
import { orderStatusTone } from '@dms/design-tokens';
import type { CycleSlotState } from '@dms/domain';
import { Badge } from '@/components/ui/primitives';

const ICONS: Record<CycleSlotState, IconType> = {
  NOT_PLACED: Clock3,
  DRAFT: FilePen,
  SUBMITTED: Send,
  CONFIRMED: CircleCheck,
  PROCESSING: PackageOpen,
  DISPATCHED: Truck,
  DELIVERED: CheckCheck,
  CANCELLED: Ban,
  REJECTED: XCircle,
};

/**
 * Order status with icon and text, so meaning never depends on colour alone
 * (DESIGN_SYSTEM.md §1.2).
 */
export function OrderStatusBadge({ status }: { status: CycleSlotState }) {
  const { t } = useTranslation('orders');
  const Icon = ICONS[status] ?? CircleDashed;
  return (
    <Badge tone={orderStatusTone[status]}>
      <Icon aria-hidden />
      {t(`status.${status}`)}
    </Badge>
  );
}
