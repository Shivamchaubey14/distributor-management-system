/**
 * Keeps the cutoff reminders (FR-NTF-04) in step with the orders, the
 * language and the person's settings: one per delivery cycle that has no
 * order yet, {@link REMINDER_MINUTES} before its cutoff.
 */
import type { Href } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBusinessDate, formatTime } from '@dms/i18n';
import { activeCycles, cutoffOf, nextDelivery, orderInSlot, useOrders } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { scheduleReminders, usePush } from '@/lib/push';
import { usePlatform } from '@/lib/staff/platform';

export function PushSync() {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const enabled = usePush((s) => s.enabled);
  const reminders = usePush((s) => s.reminders);
  const reminderMinutes = usePlatform((s) => s.settings.ordering.cutoffReminderMinutes);
  useEffect(() => {
    const now = new Date();
    const items = activeCycles().flatMap((c) => {
      const date = nextDelivery(now, c.code);
      if (orderInSlot(orders, c.code, date)) return [];
      const cutoff = cutoffOf(c.code, date);
      return [
        {
          at: new Date(Date.parse(cutoff) - reminderMinutes * 60_000),
          title: t(c.code === 'AM' ? 'push.reminderTitleAM' : 'push.reminderTitlePM'),
          body: t('push.reminderBody', {
            date: formatBusinessDate(date, lang),
            time: formatTime(cutoff, lang),
          }),
          url: `/orders/new?cycle=${c.code}` as Href,
        },
      ];
    });
    void scheduleReminders(items);
  }, [orders, lang, enabled, reminders, reminderMinutes, t]);
  return null;
}
