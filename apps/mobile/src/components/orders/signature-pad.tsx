import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, PanResponder, Pressable, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { SIGNATURE_BOX } from '@dms/contracts';
import { formatDateTime } from '@dms/i18n';
import { useLang } from '@/lib/i18n';
import { Button, Text } from '@/components/ui';
import { colors, radii } from '@/theme';

const W = SIGNATURE_BOX.width;
const H = SIGNATURE_BOX.height;
/** Points closer than this (in box units) add nothing but size. */
const STEP = 2.5;

const fmt = (n: number) => String(Math.round(Math.min(Math.max(n, 0), 10_000) * 10) / 10);

/** Strokes as SVG path data: "M x y L x y …" per stroke. */
export const strokesToPath = (strokes: [number, number][][]) =>
  strokes
    .filter((s) => s.length > 0)
    .map((s) =>
      s
        .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`)
        // A tap is a dot: a stroke of one point is drawn as a tiny line.
        .concat(s.length === 1 ? [`L${fmt(s[0]![0] + 0.5)} ${fmt(s[0]![1])}`] : [])
        .join(' '),
    )
    .join(' ');

/**
 * DEC-072: the driver signs on the dispatcher's phone. A full-screen view
 * with a wide box (3 : 1, as on the slip); the signature is kept as SVG path
 * data in a 600 x 200 box, so it prints sharp on the PDF.
 */
export function SignaturePad({
  visible,
  title,
  hint,
  busy,
  onCancel,
  onSave,
}: {
  visible: boolean;
  title: string;
  hint: string;
  busy?: boolean;
  onCancel: () => void;
  onSave: (path: string) => void;
}) {
  const { t } = useTranslation('adminOrders');
  const insets = useSafeAreaInsets();
  const [strokes, setStrokes] = useState<[number, number][][]>([]);
  const [error, setError] = useState(false);
  const width = useRef(1);
  const live = useRef<[number, number][][]>([]);

  const point = (x: number, y: number): [number, number] => {
    const k = W / width.current;
    return [x * k, y * k];
  };
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        live.current = [...live.current, [point(e.nativeEvent.locationX, e.nativeEvent.locationY)]];
        setStrokes(live.current);
        setError(false);
      },
      onPanResponderMove: (e) => {
        const stroke = live.current[live.current.length - 1];
        if (!stroke) return;
        const p = point(e.nativeEvent.locationX, e.nativeEvent.locationY);
        const last = stroke[stroke.length - 1]!;
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) < STEP) return;
        stroke.push(p);
        live.current = [...live.current];
        setStrokes(live.current);
      },
    }),
  ).current;

  const clear = () => {
    live.current = [];
    setStrokes([]);
  };
  const close = () => {
    clear();
    onCancel();
  };
  const save = () => {
    const path = strokesToPath(strokes);
    if (path.length < 8) {
      setError(true);
      return;
    }
    onSave(path);
  };
  const onLayout = (e: LayoutChangeEvent) => {
    width.current = e.nativeEvent.layout.width || 1;
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          paddingTop: insets.top + 12,
          paddingBottom: Math.max(insets.bottom, 16),
          paddingHorizontal: 16,
          gap: 16,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Pressable
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel={t('common:actions.cancel')}
            hitSlop={12}
          >
            <Ionicons name="close" size={26} color={colors.text} />
          </Pressable>
          <Text variant="subheading" weight="bold" style={{ flex: 1 }}>
            {title}
          </Text>
        </View>
        <Text color={colors.textSecondary}>{hint}</Text>
        <View
          onLayout={onLayout}
          {...responder.panHandlers}
          accessibilityLabel={t('dispatch.slip.signHere')}
          style={{
            width: '100%',
            aspectRatio: W / H,
            borderRadius: radii.lg,
            borderWidth: 2,
            borderStyle: 'dashed',
            borderColor: error ? colors.dangerText : colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`}>
            <Path d={`M30 ${H - 40} L${W - 30} ${H - 40}`} stroke={colors.border} strokeWidth={2} />
            {strokes.length ? (
              <Path
                d={strokesToPath(strokes)}
                fill="none"
                stroke="#1E3A8A"
                strokeWidth={5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </Svg>
          {strokes.length === 0 ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                inset: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text color={colors.textMuted}>{t('dispatch.slip.signHere')}</Text>
            </View>
          ) : null}
        </View>
        {error ? (
          <Text variant="caption" color={colors.dangerText}>
            {t('dispatch.slip.signEmpty')}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Button
            title={t('dispatch.slip.signClear')}
            variant="outline"
            icon="refresh"
            onPress={clear}
            disabled={busy}
            style={{ flex: 1 }}
          />
          <Button
            title={t('dispatch.slip.signSave')}
            icon="checkmark"
            onPress={save}
            loading={busy}
            style={{ flex: 1 }}
          />
        </View>
      </View>
    </Modal>
  );
}

/** A saved signature with who signed and when, or the line saying it is still to come. */
export function SignatureRow({
  path,
  at,
  by,
  signed,
  missing,
}: {
  path: string | null;
  at: string | null;
  by?: string | null;
  signed: string;
  missing: string;
}) {
  const lang = useLang();
  if (!path)
    return (
      <Text variant="caption" color={colors.warningText}>
        {missing}
      </Text>
    );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View
        style={{
          width: 132,
          aspectRatio: SIGNATURE_BOX.width / SIGNATURE_BOX.height,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.bg,
        }}
      >
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`}
        >
          <Path
            d={path}
            fill="none"
            stroke="#1E3A8A"
            strokeWidth={6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="caption" weight="bold" color={colors.successText}>
          {signed}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {[by, at ? formatDateTime(at, lang) : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </View>
  );
}
