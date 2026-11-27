/**
 * Rounded drop-down in the app's own style (not a system picker): a pill
 * trigger with an icon, the chosen value and a chevron that turns; the menu
 * opens as a card anchored under the trigger (in a Modal, so a scroll view
 * never clips it), with icons, a tick on the chosen option and a soft
 * highlight. Tapping outside or Back closes it.
 */
import { Ionicons } from '@expo/vector-icons';
import { useRef, useState, type ComponentProps, type ComponentRef } from 'react';
import { Modal, Pressable, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Text } from './index';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Icon colour for this option (cycles: morning warm, evening cool). */
  tint?: string;
}

export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  /** Screen-reader name of the control ("Cycle"). */
  label: string;
}) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const { height: screenH } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const current = options.find((o) => o.value === value) ?? options[0]!;

  const show = () => {
    trigger.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
      setAnchor({ x, y, width, height });
      setOpen(true);
    });
  };
  const menuHeight = options.length * 52 + 12;
  // Open upwards when there is no room below.
  const below = anchor.y + anchor.height + 8 + menuHeight < screenH - 24;

  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current.label}`}
        accessibilityState={{ expanded: open }}
        onPress={show}
        style={({ pressed }) => [
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            minHeight: 48,
            paddingLeft: 8,
            paddingRight: 14,
            borderRadius: radii.full,
            backgroundColor: pressed || open ? colors.primaryTint : colors.surface,
            borderWidth: 1,
            borderColor: open ? colors.primary : colors.primarySoftHover,
          },
          shadows.sm,
        ]}
      >
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: colors.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons
            name={current.icon ?? 'options-outline'}
            size={17}
            color={current.tint ?? colors.primary}
          />
        </View>
        <Text weight="bold" style={{ flex: 1 }} singleLine>
          {current.label}
        </Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.primaryText}
        />
      </Pressable>

      <Modal transparent visible={open} animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} accessibilityLabel={label}>
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(100)}
            accessibilityRole="menu"
            style={[
              {
                position: 'absolute',
                left: anchor.x,
                width: anchor.width,
                ...(below
                  ? { top: anchor.y + anchor.height + 8 }
                  : { top: Math.max(24, anchor.y - menuHeight - 8) }),
                padding: 6,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
              },
              shadows.lg,
            ]}
          >
            {options.map((o) => {
              const on = o.value === value;
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    minHeight: 48,
                    paddingHorizontal: 12,
                    borderRadius: radii.lg,
                    backgroundColor: on
                      ? colors.primarySoft
                      : pressed
                        ? colors.primaryTint
                        : 'transparent',
                  })}
                >
                  {o.icon ? (
                    <Ionicons name={o.icon} size={18} color={o.tint ?? colors.primary} />
                  ) : null}
                  <Text
                    weight={on ? 'bold' : 'semibold'}
                    color={on ? colors.primaryText : colors.text}
                    style={{ flex: 1 }}
                    singleLine
                  >
                    {o.label}
                  </Text>
                  {on ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
                </Pressable>
              );
            })}
          </Animated.View>
        </Pressable>
      </Modal>
    </>
  );
}
