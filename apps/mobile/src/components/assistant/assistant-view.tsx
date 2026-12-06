import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AssistantBlock, AssistantReply } from '@dms/contracts';
import { assistantWhatsAppNumber } from '@dms/domain';
import { AssistantChart } from '@/components/assistant-chart';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { toast } from '@/components/toast';
import { Button, Text, type IconName } from '@/components/ui';
import * as Crypto from 'expo-crypto';
import { apiErrorText, assistant, grns as grnsApi, LIVE, orders as ordersApi } from '@/lib/api';
import { shareGrnPdf } from '@/lib/staff/grn-pdf';
import { useLang } from '@/lib/i18n';
import { BUSINESS } from '@/lib/demo-profile';
import { shareDispatchSlipPdf } from '@/lib/dispatch-slip-pdf';
import { useStaff } from '@/lib/staff/access';
import { askAssistant, runAssistantAction } from '@/lib/staff/assistant';
import { shareXlsx } from '@/lib/staff/exports';
import { chatText, copyText } from '@/lib/assistant-copy';
import { xlsxBytes } from '@/lib/xlsx';
import { colors, radii, shadows } from '@/theme';

type Message =
  | { id: string; from: 'user'; text: string }
  | { id: string; from: 'assistant'; reply: AssistantReply };
type ActionState = 'waiting' | 'confirming' | 'done' | 'cancelled' | 'failed';

const TONES: Record<string, { bg: string; fg: string; line: string }> = {
  info: { bg: colors.infoSoft, fg: colors.infoText, line: colors.infoBorder },
  success: { bg: colors.successSoft, fg: colors.successText, line: colors.successBorder },
  warning: { bg: colors.warningSoft, fg: colors.warningText, line: colors.warningBorder },
  danger: { bg: colors.dangerSoft, fg: colors.dangerText, line: colors.dangerBorder },
  neutral: { bg: colors.surfaceMuted, fg: colors.textSecondary, line: colors.border },
};

/** Where the web's links go on the phone; links with no phone screen are left out. */
const ROUTES: Record<string, string> = {
  '/admin/orders': '/all-orders',
  '/admin/demand-sheet': '/demand',
  '/admin/order-windows': '/order-windows',
  '/admin/stock': '/stock-register',
  '/admin/grn': '/grn',
  '/admin/accounts': '/accounts',
  '/admin/prices': '/prices',
  // DEC-074: the distributor's screens.
  '/app/orders': '/orders',
  '/app/orders/new': '/orders/new',
  '/app/account': '/account',
  '/app/crates': '/crates',
  '/app/retailers': '/retailers',
};

/** A web link on the phone: a fixed screen, or one order of the distributor's. */
function phoneRoute(to: string): string | undefined {
  const order = /^\/app\/orders\/(\d+)$/.exec(to);
  return order ? `/orders/${order[1]}` : ROUTES[to];
}

type Group = { key: string; items: { key: string; icon: IconName }[] };

/** DEC-074: a distributor's examples: about their business, and jobs. */
const MY_GROUPS: Group[] = [
  {
    key: 'mine',
    items: [
      { key: 'my.orders', icon: 'receipt-outline' },
      { key: 'my.dues', icon: 'wallet-outline' },
      { key: 'my.slip', icon: 'bus-outline' },
      { key: 'my.prices', icon: 'pricetag-outline' },
      { key: 'my.crates', icon: 'cube-outline' },
    ],
  },
  {
    key: 'myJobs',
    items: [
      { key: 'my.place', icon: 'add-circle-outline' },
      { key: 'my.repeat', icon: 'repeat-outline' },
      { key: 'my.change', icon: 'create-outline' },
      { key: 'my.cancel', icon: 'close-circle-outline' },
      { key: 'my.pay', icon: 'cash-outline' },
    ],
  },
];

/** Example questions by kind: ask, Excel, write a message, a job. */
const GROUPS: Group[] = [
  {
    key: 'ask',
    items: [
      { key: 'orders', icon: 'receipt-outline' },
      { key: 'demand', icon: 'clipboard-outline' },
      { key: 'notOrdered', icon: 'alarm-outline' },
      { key: 'stock', icon: 'file-tray-stacked-outline' },
      { key: 'dues', icon: 'wallet-outline' },
      { key: 'distributors', icon: 'people-outline' },
    ],
  },
  {
    key: 'excel',
    items: [
      { key: 'sales', icon: 'bar-chart-outline' },
      { key: 'top', icon: 'trophy-outline' },
      { key: 'ordersExcel', icon: 'grid-outline' },
      { key: 'demandExcel', icon: 'grid-outline' },
    ],
  },
  {
    key: 'write',
    items: [
      { key: 'reminder', icon: 'chatbubble-ellipses-outline' },
      { key: 'orderReminder', icon: 'chatbubbles-outline' },
      { key: 'notice', icon: 'megaphone-outline' },
    ],
  },
  {
    key: 'jobs',
    items: [
      { key: 'confirm', icon: 'checkmark-done-outline' },
      { key: 'keepOpen', icon: 'time-outline' },
    ],
  },
];

type TableData = Extract<AssistantBlock, { type: 'table' }>;

/** A reply's table as an Excel file, shared (or downloaded in a browser). */
async function shareTable(block: TableData, subtitle: string) {
  const bytes = xlsxBytes({
    sheetName: block.title,
    title: block.title,
    subtitle,
    columns: block.columns.map((c) => ({
      header: c.label,
      width: ['product', 'firm', 'owner'].includes(c.key) ? 34 : c.key === 'number' ? 20 : 16,
    })),
    rows: block.rows.map((r) => block.columns.map((c) => r[c.key])),
  });
  return shareXlsx(block.fileName ?? 'assistant.xlsx', bytes);
}

// The conversation stays while the app is open (as the web keeps it for the tab).
let kept: { messages: Message[]; conversationId?: string; states: Record<string, ActionState> } = {
  messages: [],
  states: {},
};

/**
 * The AI assistant on the phone (DEC-066): the same questions, jobs and reply
 * blocks as the web's. Jobs come as cards; nothing changes until Confirm.
 * DEC-074: `mine` is the distributor's own assistant (their orders, account,
 * slips; place, change, cancel; pay), which needs the dairy's server.
 */
export function AssistantView({ mine = false }: { mine?: boolean }) {
  const { t } = useTranslation(['assistant', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const name = mine ? BUSINESS.ownerName : staff.name;
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<Message[]>(kept.messages);
  const [states, setStates] = useState<Record<string, ActionState>>(kept.states);
  const [conversationId, setConversationId] = useState(kept.conversationId);
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  // The answer being written: the step it is on, and the text so far.
  const [live, setLive] = useState<{ status: string; text: string } | null>(null);
  const writing = useRef<ReturnType<typeof setTimeout>[]>([]);
  /** With the API: the answer being streamed, stopped when the screen closes. */
  const asking = useRef<AbortController | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [focused, setFocused] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  /** Messages picked for copying (long press one, then tap more), as in WhatsApp. */
  const [picked, setPicked] = useState<string[]>([]);
  const picking = picked.length > 0;

  // While messages are picked, the phone's Back button lets go of them first.
  useEffect(() => {
    if (!picking) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPicked([]);
      return true;
    });
    return () => sub.remove();
  }, [picking]);

  const togglePick = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  /** Copies the picked messages (in chat order), or the whole chat when none are picked. */
  const copy = async (all: boolean) => {
    const lines = all ? messages : messages.filter((m) => picked.includes(m.id));
    if (!lines.length) return;
    const ok = await copyText(
      chatText(lines, { you: t('assistant:you'), assistant: t('assistant:title') }),
    );
    if (!ok) {
      toast(t('assistant:copy.failed'), 'error');
      return;
    }
    toast(
      all ? t('assistant:copy.chatCopied') : t('assistant:copy.copied', { count: lines.length }),
    );
    setPicked([]);
  };

  // Android draws edge to edge, so the window no longer shrinks for the keyboard:
  // the screen moves the input above it and keeps the latest message in view.
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => {
        setKeyboard(true);
        setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
      },
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboard(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    kept = { messages, states, conversationId };
  }, [messages, states, conversationId]);

  const send = (raw: string) => {
    const q = raw.trim();
    if (!q || thinking) return;
    setText('');
    setMessages((m) => [...m, { id: `u${Date.now()}`, from: 'user', text: q }]);
    setThinking(true);
    setLive({ status: t('assistant:stepUnderstanding'), text: '' });
    if (LIVE) {
      // With the API: the steps and the words arrive as the server writes them.
      const ctrl = new AbortController();
      asking.current = ctrl;
      let written = '';
      assistant
        .stream(
          { text: q, conversationId },
          (e) => {
            if (e.type === 'status') setLive({ status: e.text, text: written });
            else if (e.type === 'delta' || e.type === 'replace') {
              written = e.type === 'delta' ? written + e.text : e.text;
              setLive((l) => ({ status: l?.status ?? '', text: written }));
            }
          },
          ctrl.signal,
        )
        .then(finish)
        .catch((err: unknown) => {
          setThinking(false);
          setLive(null);
          if (!ctrl.signal.aborted) toast(apiErrorText(t, err), 'error');
        });
      return;
    }
    let reply: AssistantReply;
    if (mine) {
      // The demo data has no assistant server behind it.
      const at = Date.now();
      setTimeout(
        () =>
          finish({
            conversationId: 'demo',
            messageId: `d${at}`,
            intent: 'HELP',
            blocks: [{ type: 'text', text: t('assistant:demoMine') }],
            trace: [],
            suggestions: [],
            engine: '',
          }),
        500,
      );
      return;
    }
    try {
      reply = askAssistant(
        { name: staff.name, can: staff.can, inScope: staff.inScope },
        q,
        lang,
        conversationId,
      );
    } catch {
      setThinking(false);
      setLive(null);
      toast(t('assistant:error'), 'error');
      return;
    }
    // The answer is shown being written, as the server streams it: the steps,
    // the opening text a few words at a time, then the tables and cards.
    const first = reply.blocks[0]?.type === 'text' ? reply.blocks[0].text : '';
    const words = first.match(/\S+\s*/g) ?? [];
    const timers = writing.current;
    timers.push(setTimeout(() => setLive({ status: t('assistant:stepLooking'), text: '' }), 350));
    words.forEach((_, i) => {
      if (i % 2) return;
      timers.push(
        setTimeout(
          () => setLive((l) => ({ status: l?.status ?? '', text: words.slice(0, i + 2).join('') })),
          700 + i * 20,
        ),
      );
    });
    timers.push(setTimeout(() => finish(reply), 760 + words.length * 20));
  };

  const finish = (reply: AssistantReply) => {
    writing.current = [];
    setLive(null);
    setThinking(false);
    setConversationId(reply.conversationId);
    setMessages((m) => [...m, { id: reply.messageId, from: 'assistant', reply }]);
    const waiting = Object.fromEntries(
      reply.blocks.filter((b) => b.type === 'action').map((b) => [b.id, 'waiting' as const]),
    );
    setStates((s) => ({ ...s, ...waiting }));
    const wanted = reply.blocks.find((b) => b.type === 'table' && b.download);
    if (wanted?.type === 'table')
      void shareTable(wanted, t('assistant:title')).then((r) => {
        if (r === 'UNAVAILABLE') toast(t('assistant:error'), 'error');
      });
  };

  useEffect(
    () => () => {
      writing.current.forEach(clearTimeout);
      asking.current?.abort();
    },
    [],
  );

  const clear = () => {
    setPicked([]);
    setMessages([]);
    setStates({});
    setConversationId(undefined);
  };

  const lastAssistant = [...messages].reverse().find((m) => m.from === 'assistant');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={
          picking ? t('assistant:copy.picked', { count: picked.length }) : t('assistant:title')
        }
        fallback={(mine ? '/home' : '/staff-more') as Href}
        right={
          picking ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <HeaderIcon
                icon="copy-outline"
                label={t('assistant:copy.copy')}
                onPress={() => copy(false)}
              />
              <HeaderIcon
                icon="close"
                label={t('assistant:copy.cancel')}
                onPress={() => setPicked([])}
              />
            </View>
          ) : messages.length ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <HeaderIcon
                icon="copy-outline"
                label={t('assistant:copy.chat')}
                onPress={() => copy(true)}
              />
              <HeaderIcon icon="refresh-outline" label={t('assistant:clear')} onPress={clear} />
            </View>
          ) : undefined
        }
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <LinearGradient
          colors={[colors.primaryTint, colors.bg, colors.bg]}
          locations={[0, 0.45, 1]}
          style={{ flex: 1 }}
        >
          <ScrollView
            ref={scroll}
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
          >
            {messages.length === 0 ? (
              <Welcome name={name.split(' ')[0] ?? ''} onPick={send} mine={mine} />
            ) : null}
            {messages.map((m) => (
              <Pressable
                key={m.id}
                onLongPress={() => togglePick(m.id)}
                onPress={picking ? () => togglePick(m.id) : undefined}
                delayLongPress={350}
                accessibilityHint={t('assistant:copy.hint')}
                style={{
                  marginHorizontal: -16,
                  paddingHorizontal: 16,
                  paddingVertical: 4,
                  backgroundColor: picked.includes(m.id) ? colors.primarySoft : 'transparent',
                }}
              >
                {m.from === 'user' ? (
                  <LinearGradient
                    colors={[colors.primaryAccent, colors.primary]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[
                      {
                        alignSelf: 'flex-end',
                        maxWidth: '85%',
                        borderRadius: radii.lg + 4,
                        borderBottomRightRadius: 4,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                      },
                      shadows.sm,
                    ]}
                  >
                    <Text color={colors.textOnPrimary}>{m.text}</Text>
                  </LinearGradient>
                ) : (
                  <Reply
                    reply={m.reply}
                    states={states}
                    setState={(id, s) => setStates((x) => ({ ...x, [id]: s }))}
                    suggestions={
                      m === lastAssistant && !thinking && !picking ? m.reply.suggestions : []
                    }
                    onSuggest={send}
                  />
                )}
              </Pressable>
            ))}
            {thinking ? (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <Avatar />
                <View style={{ flex: 1, gap: 8 }}>
                  {live?.text ? (
                    <Bubble>
                      <Text accessibilityLiveRegion="polite">
                        {live.text}
                        <Text color={colors.primary}>▍</Text>
                      </Text>
                    </Bubble>
                  ) : null}
                  <View
                    style={{
                      alignSelf: 'flex-start',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 999,
                      backgroundColor: colors.primaryTint,
                    }}
                  >
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text variant="caption" weight="semibold" color={colors.primaryText}>
                      {live?.status || t('assistant:thinking')}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}
          </ScrollView>
        </LinearGradient>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 10,
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: keyboard ? 10 : Math.max(insets.bottom, 10),
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderTopColor: colors.primarySoft,
            ...shadows.md,
          }}
        >
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={t('assistant:placeholder')}
            placeholderTextColor={colors.textMuted}
            multiline
            accessibilityLabel={t('assistant:placeholder')}
            onSubmitEditing={() => send(text)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            blurOnSubmit
            returnKeyType="send"
            style={{
              flex: 1,
              maxHeight: 110,
              minHeight: 44,
              borderWidth: focused ? 2 : 1,
              borderColor: focused ? colors.primary : colors.primaryMuted,
              borderRadius: 22,
              paddingHorizontal: focused ? 15 : 16,
              paddingVertical: 10,
              fontSize: 15,
              color: colors.text,
              backgroundColor: focused ? colors.surface : colors.primaryTint,
              textAlignVertical: 'center',
              // The orange border is the focus ring; no browser outline in the web preview.
              ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
            }}
          />
          <Pressable
            onPress={() => send(text)}
            disabled={!text.trim() || thinking}
            accessibilityRole="button"
            accessibilityLabel={t('assistant:send')}
          >
            <LinearGradient
              colors={
                text.trim() && !thinking
                  ? [colors.primaryAccent, colors.primary]
                  : [colors.borderStrong, colors.borderStrong]
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                width: 46,
                height: 46,
                borderRadius: 23,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="send" size={18} color={colors.textOnPrimary} />
            </LinearGradient>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

function HeaderIcon({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={10}
      style={({ pressed }) => ({
        padding: 6,
        borderRadius: 999,
        backgroundColor: pressed ? colors.primarySoft : 'transparent',
      })}
    >
      <Ionicons name={icon} size={22} color={colors.primaryText} />
    </Pressable>
  );
}

function Avatar({ size = 30 }: { size?: number }) {
  return (
    <LinearGradient
      colors={[colors.primaryAccent, colors.primary]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
        },
        shadows.sm,
      ]}
    >
      <Ionicons name="sparkles" size={size / 2} color={colors.textOnPrimary} />
    </LinearGradient>
  );
}

function Welcome({
  name,
  onPick,
  mine,
}: {
  name: string;
  onPick: (q: string) => void;
  mine: boolean;
}) {
  const { t } = useTranslation('assistant');
  return (
    <Reveal index={0} style={{ gap: 14 }}>
      <LinearGradient
        colors={[colors.primarySoft, colors.primaryTint, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          {
            borderRadius: radii.lg + 6,
            padding: 18,
            gap: 8,
            borderWidth: 1,
            borderColor: colors.primarySoft,
          },
          shadows.sm,
        ]}
      >
        <Avatar size={44} />
        <Text variant="heading" weight="bold">
          {t('greeting', { name })}
        </Text>
        <Text variant="caption" color={colors.textSecondary}>
          {mine ? t('descriptionMine') : t('description')}
        </Text>
      </LinearGradient>
      <Text variant="label" color={colors.textMuted}>
        {mine ? t('greetingHintMine') : t('greetingHint')}
      </Text>
      {(mine ? MY_GROUPS : GROUPS).map((g) => (
        <View key={g.key} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View
              style={{
                width: 4,
                height: 14,
                borderRadius: 2,
                backgroundColor: colors.primaryAccent,
              }}
            />
            <Text variant="label" weight="bold" color={colors.primaryText}>
              {t(`groups.${g.key}`)}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {g.items.map((e) => (
              <Pressable
                key={e.key}
                onPress={() => onPick(t(`examples.${e.key}`))}
                accessibilityRole="button"
                style={({ pressed }) => [
                  {
                    width: '48%',
                    flexGrow: 1,
                    borderRadius: radii.lg,
                    opacity: pressed ? 0.85 : 1,
                  },
                  shadows.sm,
                ]}
              >
                <LinearGradient
                  colors={[colors.primarySoft, colors.surface]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{
                    flex: 1,
                    padding: 12,
                    gap: 10,
                    borderRadius: radii.lg,
                    borderWidth: 1,
                    borderColor: colors.primarySoft,
                  }}
                >
                  <LinearGradient
                    colors={[colors.primaryAccent, colors.primary]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: radii.md,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Ionicons name={e.icon} size={18} color={colors.textOnPrimary} />
                  </LinearGradient>
                  <Text variant="caption" weight="semibold">
                    {t(`examples.${e.key}`)}
                  </Text>
                </LinearGradient>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </Reveal>
  );
}

function Reply({
  reply,
  states,
  setState,
  suggestions,
  onSuggest,
}: {
  reply: AssistantReply;
  states: Record<string, ActionState>;
  setState: (id: string, s: ActionState) => void;
  suggestions: string[];
  onSuggest: (q: string) => void;
}) {
  const { t } = useTranslation('assistant');
  const [trace, setTrace] = useState(false);
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <Avatar />
      <View style={{ flex: 1, gap: 10 }}>
        {reply.blocks.map((b, i) => (
          <Block key={i} block={b} states={states} setState={setState} />
        ))}
        {reply.trace.length ? (
          <View style={{ gap: 6 }}>
            <Pressable
              onPress={() => setTrace((x) => !x)}
              accessibilityRole="button"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Ionicons
                name={trace ? 'chevron-down' : 'chevron-forward'}
                size={14}
                color={colors.textMuted}
              />
              <Text variant="caption" color={colors.textMuted}>
                {trace ? t('hide') : t('trace')}
              </Text>
            </Pressable>
            {trace ? (
              <View
                style={{
                  gap: 4,
                  padding: 10,
                  borderRadius: radii.md,
                  backgroundColor: colors.infoSoft,
                  borderLeftWidth: 3,
                  borderLeftColor: colors.info,
                }}
              >
                {reply.trace.map((s, i) => (
                  <Text key={i} variant="caption" color={colors.infoText}>
                    {`${i + 1}. ${s.step}: ${s.detail}`}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
        {suggestions.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {suggestions.map((s) => (
              <Pressable
                key={s}
                onPress={() => onSuggest(s)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  maxWidth: '100%',
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.primaryMuted,
                  backgroundColor: pressed ? colors.primarySoft : colors.primaryTint,
                })}
              >
                <Text variant="caption" weight="semibold" color={colors.primaryText}>
                  {s}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The assistant's words: a warm orange wash, as the web's hero cards. */
function Bubble({ children }: { children: ReactNode }) {
  return (
    <LinearGradient
      colors={[colors.primarySoft, colors.primaryTint]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        {
          alignSelf: 'flex-start',
          maxWidth: '100%',
          borderRadius: radii.lg + 4,
          borderTopLeftRadius: 4,
          paddingHorizontal: 14,
          paddingVertical: 11,
          gap: 10,
          borderWidth: 1,
          borderColor: colors.primaryMuted,
          borderLeftWidth: 3,
          borderLeftColor: colors.primaryAccent,
        },
        shadows.sm,
      ]}
    >
      {children}
    </LinearGradient>
  );
}

function Block({
  block,
  states,
  setState,
}: {
  block: AssistantBlock;
  states: Record<string, ActionState>;
  setState: (id: string, s: ActionState) => void;
}) {
  const { t } = useTranslation(['assistant', 'common']);
  switch (block.type) {
    case 'text':
      return (
        <Bubble>
          <Text>{block.text}</Text>
        </Bubble>
      );
    case 'stats':
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {block.items.map((s) => {
            const tone = TONES[s.tone] ?? TONES.neutral!;
            return (
              <LinearGradient
                key={s.label}
                colors={[tone.bg, colors.surface]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[
                  {
                    width: '48%',
                    flexGrow: 1,
                    padding: 12,
                    gap: 2,
                    borderRadius: radii.lg,
                    borderWidth: 1,
                    borderColor: tone.line,
                  },
                  shadows.sm,
                ]}
              >
                <Text variant="caption" color={tone.fg}>
                  {s.label}
                </Text>
                <Text variant="subheading" weight="bold" color={tone.fg} singleLine>
                  {s.value}
                </Text>
              </LinearGradient>
            );
          })}
        </View>
      );
    case 'table':
      return <Table block={block} />;
    case 'chart':
      return <AssistantChart block={block} />;
    case 'link': {
      const to = phoneRoute(block.to);
      if (!to) return null;
      return (
        <Button
          title={block.label}
          variant="outline"
          size="sm"
          icon="open-outline"
          onPress={() => router.push(to as Href)}
          style={{ alignSelf: 'flex-start' }}
        />
      );
    }
    case 'action': {
      const state = states[block.id] ?? 'waiting';
      const confirm = () => {
        setState(block.id, 'confirming');
        if (LIVE) {
          // The normal API call, with this person's own session and permissions.
          void assistant
            .run(block, Crypto.randomUUID())
            .then(() => setState(block.id, 'done'))
            .catch((err: unknown) => {
              setState(block.id, 'failed');
              toast(t('assistant:action.failed', { message: apiErrorText(t, err) }), 'error');
            });
          return;
        }
        const error = runAssistantAction(block.id);
        setState(block.id, error ? 'failed' : 'done');
        if (error) toast(t('assistant:action.failed', { message: error }), 'error');
      };
      const ended = state === 'done' || state === 'cancelled' || state === 'failed';
      return (
        <View
          style={[
            {
              borderRadius: radii.lg,
              borderWidth: 1,
              borderColor: block.destructive ? colors.dangerBorder : colors.primaryMuted,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            },
            shadows.sm,
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              padding: 12,
              backgroundColor: block.destructive ? colors.dangerSoft : colors.primaryTint,
            }}
          >
            <Ionicons
              name={block.destructive ? 'warning-outline' : 'flash-outline'}
              size={18}
              color={block.destructive ? colors.dangerText : colors.primaryText}
            />
            <Text
              weight="bold"
              color={block.destructive ? colors.dangerText : colors.primaryText}
              style={{ flex: 1 }}
            >
              {block.title}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 8 }}>
            {block.lines.map((l) => (
              <View key={l.label} style={{ flexDirection: 'row', gap: 10 }}>
                <Text variant="caption" color={colors.textMuted} style={{ width: 96 }}>
                  {l.label}
                </Text>
                <Text variant="caption" weight="semibold" style={{ flex: 1 }}>
                  {l.value}
                </Text>
              </View>
            ))}
            {state === 'waiting' || state === 'confirming' ? (
              <>
                <Text variant="caption" color={colors.textMuted}>
                  {t('assistant:action.safe')}
                </Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                  <Button
                    title={block.confirmLabel}
                    variant={block.destructive ? 'danger' : 'primary'}
                    size="sm"
                    loading={state === 'confirming'}
                    onPress={confirm}
                    style={{ flex: 1 }}
                  />
                  <Button
                    title={t('assistant:action.cancel')}
                    variant="outline"
                    size="sm"
                    disabled={state === 'confirming'}
                    onPress={() => setState(block.id, 'cancelled')}
                    style={{ flex: 1 }}
                  />
                </View>
              </>
            ) : null}
            {ended ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  padding: 10,
                  borderRadius: radii.md,
                  backgroundColor:
                    state === 'done'
                      ? colors.successSoft
                      : state === 'failed'
                        ? colors.dangerSoft
                        : colors.surfaceMuted,
                }}
              >
                <Ionicons
                  name={
                    state === 'done'
                      ? 'checkmark-circle'
                      : state === 'failed'
                        ? 'alert-circle'
                        : 'close-circle-outline'
                  }
                  size={18}
                  color={
                    state === 'done'
                      ? colors.successText
                      : state === 'failed'
                        ? colors.dangerText
                        : colors.textMuted
                  }
                />
                <Text variant="caption" weight="semibold" style={{ flex: 1 }}>
                  {state === 'done'
                    ? block.doneText
                    : state === 'failed'
                      ? t('assistant:action.failed', { message: '' }).replace(/[:：]\s*$/, '')
                      : t('assistant:action.cancelled')}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      );
    }
    case 'pay':
      return (
        <Button
          title={block.label}
          icon="cash-outline"
          // The app's own payment sheet opens on the order, or on the account (DEC-074).
          onPress={() =>
            router.push(
              (block.orderId ? `/orders/${block.orderId}?pay=1` : '/account?pay=1') as Href,
            )
          }
          style={{ alignSelf: 'flex-start' }}
        />
      );
    case 'document':
      return <SlipButton block={block} />;
    case 'draft':
      return <Draft block={block} />;
    default:
      return null;
  }
}

/** A message the assistant wrote: share it, or open WhatsApp with it filled in. */
/** DEC-074: a dispatch slip the assistant offers, made into a PDF as on the order screen. */
function SlipButton({ block }: { block: Extract<AssistantBlock, { type: 'document' }> }) {
  const { t } = useTranslation(['assistant', 'adminOrders', 'stock']);
  const lang = useLang();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const tr = (k: string, o?: Record<string, unknown>) =>
        t(k as never, o as never) as unknown as string;
      if (block.kind === 'GRN' && block.grnId) {
        await shareGrnPdf(await grnsApi.get(block.grnId), tr);
        return;
      }
      if (!block.orderId) throw new Error('no order');
      const order = await ordersApi.get(block.orderId);
      const slip = order.dispatchSlips.find((s) => s.id === block.slipId);
      if (!slip) throw new Error('slip not found');
      await shareDispatchSlipPdf(slip, lang, tr);
    } catch {
      toast(t('assistant:documentFailed'), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      title={block.label}
      icon="download-outline"
      loading={busy}
      onPress={() => void make()}
      style={{ alignSelf: 'flex-start' }}
    />
  );
}

function Draft({ block }: { block: Extract<AssistantBlock, { type: 'draft' }> }) {
  const { t } = useTranslation('assistant');
  const number = assistantWhatsAppNumber(block.to);
  const copyDraft = async () => {
    if (await copyText(block.text)) toast(t('draft.copied'));
    else toast(t('copy.failed'), 'error');
  };
  const share = async () => {
    try {
      await Share.share({ message: block.text, title: block.title });
    } catch {
      toast(t('error'), 'error');
    }
  };
  const whatsapp = async () => {
    const text = encodeURIComponent(block.text);
    const app = `whatsapp://send?text=${text}${number ? `&phone=${number}` : ''}`;
    const web = `https://wa.me/${number ?? ''}?text=${text}`;
    try {
      if (Platform.OS !== 'web' && (await Linking.canOpenURL(app))) await Linking.openURL(app);
      else await Linking.openURL(web);
    } catch {
      toast(t('error'), 'error');
    }
  };
  return (
    <View
      style={[
        {
          borderRadius: radii.lg,
          borderWidth: 1,
          borderColor: colors.successBorder,
          backgroundColor: colors.surface,
          overflow: 'hidden',
        },
        shadows.sm,
      ]}
    >
      <LinearGradient
        colors={[colors.successSoft, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 }}
      >
        <Ionicons name="chatbubble-ellipses" size={18} color={colors.successText} />
        <Text weight="bold" color={colors.successText} style={{ flex: 1 }}>
          {block.title}
        </Text>
      </LinearGradient>
      <Text selectable style={{ paddingHorizontal: 14, paddingVertical: 12 }}>
        {block.text}
      </Text>
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingBottom: 12 }}>
        <Button
          title={t('draft.copy')}
          variant="outline"
          size="sm"
          icon="copy-outline"
          onPress={copyDraft}
          style={{ flex: 1 }}
        />
        <Button
          title={t('draft.share')}
          variant="outline"
          size="sm"
          icon="share-social-outline"
          onPress={share}
          style={{ flex: 1 }}
        />
        <Button
          title={t('draft.whatsappShort')}
          size="sm"
          icon="logo-whatsapp"
          onPress={whatsapp}
          style={{ flex: 1 }}
        />
      </View>
      <Text
        variant="caption"
        color={colors.textMuted}
        style={{
          paddingHorizontal: 14,
          paddingVertical: 8,
          backgroundColor: colors.surfaceMuted,
        }}
      >
        {t('draft.hint')}
      </Text>
    </View>
  );
}

function Table({ block }: { block: TableData }) {
  const { t } = useTranslation('assistant');
  const width = (align: string, i: number) => (i === 0 ? 140 : align === 'right' ? 90 : 100);
  const share = async () => {
    const r = await shareTable(block, t('title'));
    if (r === 'UNAVAILABLE') toast(t('error'), 'error');
  };
  return (
    <View
      style={[
        {
          backgroundColor: colors.surface,
          borderRadius: radii.lg,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
          overflow: 'hidden',
        },
        shadows.sm,
      ]}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 10,
          backgroundColor: colors.infoSoft,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text weight="bold" color={colors.infoText}>
            {block.title}
          </Text>
          <Text variant="caption" color={colors.infoText}>
            {t('rows', { count: block.rows.length })}
          </Text>
        </View>
        {block.fileName ? (
          <Button title={t('excelButton')} icon="grid-outline" size="sm" onPress={share} />
        ) : null}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View style={{ flexGrow: 1 }}>
          <View
            style={{
              flexDirection: 'row',
              backgroundColor: colors.surfaceMuted,
              borderBottomWidth: 1,
              borderBottomColor: colors.borderSubtle,
            }}
          >
            {block.columns.map((c, i) => (
              <Text
                key={c.key}
                variant="caption"
                weight="bold"
                color={colors.textSecondary}
                align={c.align === 'right' ? 'right' : 'left'}
                style={{
                  minWidth: width(c.align, i),
                  flexBasis: width(c.align, i),
                  flexGrow: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                }}
              >
                {c.label}
              </Text>
            ))}
          </View>
          {block.rows.map((r, ri) => (
            <View
              key={ri}
              style={{
                flexDirection: 'row',
                backgroundColor: ri % 2 ? colors.primaryTint : colors.surface,
              }}
            >
              {block.columns.map((c, i) => (
                <Text
                  key={c.key}
                  variant="caption"
                  weight={i === 0 ? 'semibold' : 'regular'}
                  align={c.align === 'right' ? 'right' : 'left'}
                  style={{
                    minWidth: width(c.align, i),
                    flexBasis: width(c.align, i),
                    flexGrow: 1,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                  }}
                >
                  {String(r[c.key] ?? '')}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
