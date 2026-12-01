/**
 * Pieces the staff "Manage" screens share (distributors, registrations,
 * retailers, crates, accounts): a search box, a reason sheet, status badges,
 * an empty state and label/value rows.
 */
import { Ionicons } from '@expo/vector-icons';
import { Children, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import type { DistributorStatus } from '@dms/domain';
import { Badge } from '@/components/badges';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import type { Verification } from '@/lib/demo-profile';
import { useLang } from '@/lib/i18n';
import { colors, radii } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        minHeight: 46,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <Ionicons name="search" size={18} color={colors.textMuted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textDisabled}
        accessibilityLabel={placeholder}
        style={{ flex: 1, paddingVertical: 8, color: colors.text, fontSize: 15 }}
      />
      {value ? (
        <Pressable onPress={() => onChange('')} hitSlop={8} accessibilityRole="button">
          <Ionicons name="close-circle" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const D_TONE: Record<DistributorStatus, 'success' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  PENDING_APPROVAL: 'warning',
  SUSPENDED: 'danger',
  INACTIVE: 'neutral',
  REJECTED: 'danger',
};

export function DistributorStatusBadge({ status }: { status: DistributorStatus }) {
  const { t } = useTranslation('parties');
  return <Badge tone={D_TONE[status]}>{t(`distributorStatus.${status}`)}</Badge>;
}

const V_TONE: Record<Verification, 'success' | 'info' | 'danger' | 'neutral'> = {
  VERIFIED: 'success',
  PENDING: 'info',
  REJECTED: 'danger',
  EXPIRED: 'neutral',
};

export function VerificationBadge({ status }: { status: Verification }) {
  const { t } = useTranslation('parties');
  return <Badge tone={V_TONE[status]}>{t(`verification.${status}`)}</Badge>;
}

export function EmptyState({ icon, title }: { icon: IconName; title: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 8, paddingVertical: 36 }}>
      <Ionicons name={icon} size={32} color={colors.textMuted} />
      <Text color={colors.textMuted} align="center">
        {title}
      </Text>
    </View>
  );
}

/** A label above its value, for detail cards. */
export function InfoRow({
  label,
  value,
  right,
}: {
  label: string;
  value: ReactNode;
  right?: ReactNode;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="caption" color={colors.textMuted}>
          {label}
        </Text>
        {typeof value === 'string' ? <Text weight="semibold">{value}</Text> : value}
      </View>
      {right}
    </View>
  );
}

/**
 * A bottom sheet asking for a reason (required or optional) before an action
 * the other side sees: reject, suspend, deactivate, reactivate.
 */
export function ReasonSheet({
  visible,
  title,
  body,
  label,
  confirmLabel,
  required = true,
  danger = true,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  body?: string;
  label: string;
  confirmLabel: string;
  required?: boolean;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useTranslation(['mobile', 'common']);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    if (visible) {
      setReason('');
      setError(false);
    }
  }, [visible]);
  return (
    <Sheet visible={visible} onClose={onClose} title={title} subtitle={body}>
      <Text variant="label">
        {label}
        {required ? (
          <Text variant="label" color={colors.dangerText}>
            {' *'}
          </Text>
        ) : null}
      </Text>
      <TextInput
        value={reason}
        onChangeText={(v) => {
          setReason(v);
          setError(false);
        }}
        multiline
        maxLength={255}
        accessibilityLabel={label}
        style={{
          minHeight: 88,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.borderInput,
          backgroundColor: colors.surface,
          padding: 12,
          color: colors.text,
          fontSize: 15,
          textAlignVertical: 'top',
        }}
      />
      {error ? (
        <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
          {t('mobile:staff.reasonNeeded')}
        </Text>
      ) : null}
      <Button
        variant={danger ? 'danger' : 'primary'}
        title={confirmLabel}
        onPress={() => {
          if (required && !reason.trim()) return setError(true);
          onConfirm(reason.trim());
        }}
      />
      <Button variant="ghost" title={t('common:actions.cancel')} onPress={onClose} />
    </Sheet>
  );
}

/**
 * Two or more action buttons: side by side when there is room, stacked full
 * width in Hindi or on narrow phones, so labels never wrap or get cut off.
 */
export function ButtonRow({
  children,
  padded,
  stack,
}: {
  children: ReactNode;
  padded?: boolean;
  /** Always one under the other (long labels). */
  stack?: boolean;
}) {
  const lang = useLang();
  const { width } = useWindowDimensions();
  const row = !stack && lang === 'en' && width >= 360;
  const items = Children.toArray(children);
  return (
    <View
      style={{
        flexDirection: row ? 'row' : 'column-reverse',
        gap: 10,
        padding: padded ? 14 : 0,
      }}
    >
      {items.map((c, i) => (
        <View key={i} style={row ? { flex: 1 } : undefined}>
          {c}
        </View>
      ))}
    </View>
  );
}
