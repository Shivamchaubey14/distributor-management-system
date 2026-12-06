import { View } from 'react-native';
import type { AssistantBlock } from '@dms/contracts';
import { formatMoney, formatNumber } from '@dms/i18n';
import { Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type ChartData = Extract<AssistantBlock, { type: 'chart' }>;

/**
 * A chart in an answer. On the phone every chart is drawn as labelled bars
 * (a ranking, or one bar per date for a trend): readable on a narrow screen
 * and drawn with plain views, so it needs no native chart library.
 */
export function AssistantChart({ block }: { block: ChartData }) {
  const lang = useLang();
  const max = Math.max(...block.points.map((p) => p.value), 0);
  const text = (v: number) =>
    block.unit === 'money' ? formatMoney(String(v), lang) : formatNumber(v, lang);
  return (
    <View
      accessibilityLabel={block.title}
      style={[
        {
          gap: 10,
          padding: 12,
          borderRadius: radii.lg,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
        },
        shadows.sm,
      ]}
    >
      <Text weight="bold">{block.title}</Text>
      {block.points.map((p, i) => (
        <View key={`${p.label}-${i}`} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text variant="caption" style={{ flex: 1 }} numberOfLines={1}>
              {p.label}
            </Text>
            <Text variant="caption" weight="bold">
              {text(p.value)}
            </Text>
          </View>
          <View
            style={{
              height: 8,
              borderRadius: 4,
              backgroundColor: colors.primaryTint,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                height: 8,
                borderRadius: 4,
                width: `${max > 0 ? Math.max(2, (p.value / max) * 100) : 0}%`,
                backgroundColor: colors.primaryAccent,
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
