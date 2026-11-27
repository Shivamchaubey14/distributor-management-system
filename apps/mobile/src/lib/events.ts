/**
 * Something happened that the distributor should hear about: it goes into
 * the inbox in both languages (FR-NTF-03) and, when notifications are on,
 * shows on the phone in the reader's language (FR-NTF-02). With the API the
 * server raises these; the demo raises the ones this phone causes itself.
 */
import type { Href } from 'expo-router';
import type { NotificationKind } from './demo-notifications';
import { useNotifications } from './demo-notifications';
import { i18n } from './i18n';
import { notifyNow } from './push';

export function announce(
  kind: NotificationKind,
  key: 'placed' | 'paid',
  values: { en: Record<string, string>; hi: Record<string, string> },
  link: Href | null,
) {
  const en = i18n.getFixedT('en', 'mobile');
  const hi = i18n.getFixedT('hi', 'mobile');
  const item = {
    kind,
    titleEn: en(`push.${key}Title`, values.en),
    titleHi: hi(`push.${key}Title`, values.hi),
    bodyEn: en(`push.${key}Body`, values.en),
    bodyHi: hi(`push.${key}Body`, values.hi),
    link,
  };
  useNotifications.getState().add(item);
  const lang = i18n.language === 'hi';
  void notifyNow(
    lang ? item.titleHi : item.titleEn,
    lang ? item.bodyHi : item.bodyEn,
    link ?? undefined,
  );
}
