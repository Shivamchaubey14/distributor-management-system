import { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { formatDateTime } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { EmptyState, InfoRow, SearchBox } from '@/components/staff/admin';
import { Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { usePlatform, type AuditRow } from '@/lib/staff/platform';
import { colors } from '@/theme';

const show = (v: unknown) =>
  v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);

/**
 * The audit log (as the web admin's, audit.view): every change staff made,
 * newest first, with who, what and the fields before and after. Read-only.
 */
export default function StaffAuditScreen() {
  const { t } = useTranslation(['administration', 'mobile', 'common']);
  const lang = useLang();
  const audit = usePlatform((s) => s.audit);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<AuditRow | null>(null);
  const needle = q.trim().toLowerCase();
  const action = (a: string) =>
    t(`administration:audit.actions.${a.replace(/\./g, '_')}`, { defaultValue: a });
  const entity = (e: string) => t(`administration:audit.entities.${e}`, { defaultValue: e });
  const list = useMemo(
    () =>
      [...audit]
        .reverse()
        .filter(
          (r) =>
            !needle ||
            [r.actor ?? '', r.action, action(r.action), r.entityId].some((x) =>
              x.toLowerCase().includes(needle),
            ),
        ),
    [audit, needle],
  );
  const fields = open
    ? [...new Set([...Object.keys(open.before ?? {}), ...Object.keys(open.after ?? {})])]
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('administration:audit.title')}
        subtitle={t('mobile:manage.recordCount', { count: list.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="caption" color={colors.textMuted}>
          {t('administration:audit.description')}
        </Text>
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder={t('administration:audit.searchPlaceholder')}
        />
        {list.length === 0 ? (
          <EmptyState icon="document-lock-outline" title={t('administration:audit.empty')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.slice(0, 200).map((r) => (
                <Pressable
                  key={r.id}
                  accessibilityRole="button"
                  onPress={() => setOpen(r)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    backgroundColor: pressed ? colors.surfaceHover : undefined,
                  })}
                >
                  <Ionicons
                    name={r.actor ? 'person-circle-outline' : 'cog-outline'}
                    size={24}
                    color={colors.primary}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" numberOfLines={1}>
                      {action(r.action)}
                    </Text>
                    <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                      {entity(r.entityType)} {r.entityId} ·{' '}
                      {r.actor ?? t('administration:audit.system')}
                    </Text>
                    <Text variant="caption" color={colors.textMuted}>
                      {formatDateTime(r.at, lang)}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textDisabled} />
                </Pressable>
              ))}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>
      <Sheet
        visible={!!open}
        onClose={() => setOpen(null)}
        title={open ? action(open.action) : ''}
        subtitle={
          open
            ? `${entity(open.entityType)} ${open.entityId} · ${open.actor ?? t('administration:audit.system')} · ${formatDateTime(open.at, lang)}`
            : ''
        }
      >
        {fields.length === 0 ? (
          <Text color={colors.textMuted}>{t('administration:audit.noDetails')}</Text>
        ) : (
          <ScrollView style={{ maxHeight: 420 }}>
            <GroupedList>
              {fields.map((f) => (
                <InfoRow
                  key={f}
                  label={f}
                  value={
                    <View style={{ gap: 2 }}>
                      <Text variant="caption" color={colors.textMuted}>
                        {t('administration:audit.before')}: {show(open?.before?.[f])}
                      </Text>
                      <Text weight="semibold">
                        {t('administration:audit.after')}: {show(open?.after?.[f])}
                      </Text>
                    </View>
                  }
                />
              ))}
            </GroupedList>
          </ScrollView>
        )}
      </Sheet>
    </View>
  );
}
