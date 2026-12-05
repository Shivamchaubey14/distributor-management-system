import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TbAlertTriangle as AlertTriangle,
  TbArrowRight as ArrowRight,
  TbBrandWhatsapp as WhatsApp,
  TbBuildingWarehouse as Warehouse,
  TbChartBar as ChartBar,
  TbCheck as Check,
  TbClock as Clock,
  TbCopy as Copy,
  TbChevronDown as ChevronDown,
  TbCircleCheckFilled as CheckFilled,
  TbClipboardList as ClipboardList,
  TbCash as Cash,
  TbDownload as Download,
  TbEdit as Edit,
  TbRepeat as Repeat,
  TbTruckDelivery as Truck,
  TbTrash as Trash,
  TbBox as Box,
  TbTag as Tag,
  TbFileSpreadsheet as FileSpreadsheet,
  TbListDetails as ListDetails,
  TbLock as Lock,
  TbMessage as Message,
  TbMessageDots as MessageDots,
  TbPlus as Plus,
  TbRefresh as Refresh,
  TbSend as Send,
  TbSparkles as Sparkles,
  TbTrophy as Trophy,
  TbUserCheck as UserCheck,
  TbUsers as Users,
  TbWallet as Wallet,
  TbX as X,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { isApiError } from '@dms/api-client';
import { assistantWhatsAppNumber } from '@dms/domain';
import { toast } from 'sonner';
import type { AssistantBlock, AssistantReply } from '@dms/contracts';
import { PageHeader } from '@/components/common/states';
import { ChartBlock } from './ChartBlock';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/primitives';
import { PaymentWindow } from '@/features/accounts/PaymentWindow';
import { downloadDispatchSlip } from '@/features/orders/dispatch-slip';
import { grnBookPage, localizeGrn } from '@/features/stock/grn-book';
import { downloadGrnPdf } from '@/features/stock/grn-pdf';
import { grnProducts } from '@/features/stock/shared';
import { assistant, catalogueAdmin, grn, orders } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { saveExcel } from '@/lib/excel';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';

type Message =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'assistant'; reply: AssistantReply }
  | { id: string; role: 'error'; text: string };

/** The conversation survives a page refresh in this tab only (a convenience, not a record). */
const STORE_KEY = 'dms.assistant.conversation';

function loadConversation(): { id: string | null; messages: Message[] } {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw) as { id: string | null; messages: Message[] };
  } catch {
    // Storage blocked or unreadable: start fresh.
  }
  return { id: null, messages: [] };
}

const TONE: Record<string, string> = {
  neutral: 'from-surface-muted text-text-secondary ring-border',
  info: 'from-info-soft text-info-text ring-info/30',
  success: 'from-success-soft text-success-text ring-success/30',
  warning: 'from-warning-soft text-warning-text ring-warning/35',
  danger: 'from-danger-soft text-danger-text ring-danger/30',
};

/**
 * The AI assistant (DEC-066): a conversation in English or Hindi. Answers
 * come as text, figures, tables (download as Excel) and links into the app;
 * jobs come as action cards that run only when the user confirms, through the
 * normal API with the user's own access.
 */
export function AssistantPage() {
  const { t, i18n } = useTranslation('assistant');
  const name = useAuth((s) => s.principal?.fullName ?? '');
  // DEC-074: a distributor's assistant works on their own orders, account and slips.
  const mine = useAuth((s) => s.principal?.userType === 'DISTRIBUTOR');
  const [conversation, setConversation] = useState(loadConversation);
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(conversation));
    } catch {
      // Not kept across refreshes; the conversation still works.
    }
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [conversation]);

  // The answer being written: the step it is on, and the text so far.
  const [live, setLive] = useState<{ status: string; text: string } | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  const busy = live !== null;

  const addMessage = (m: Message, id?: string) =>
    setConversation((c) => ({ id: id ?? c.id, messages: [...c.messages, m] }));

  const ask = async (q: string) => {
    const stop = new AbortController();
    stopRef.current = stop;
    addMessage({ id: `u_${Date.now()}`, role: 'user', text: q });
    setLive({ status: t('working'), text: '' });
    let written = '';
    try {
      const reply = await assistant.stream(
        { text: q, ...(conversation.id ? { conversationId: conversation.id } : {}) },
        (event) => {
          if (event.type === 'status')
            setLive((l) => ({ status: event.text, text: l?.text ?? '' }));
          if (event.type === 'delta') {
            written += event.text;
            setLive((l) => ({ status: l?.status ?? '', text: written }));
          }
          if (event.type === 'replace') {
            written = event.text;
            setLive((l) => ({ status: l?.status ?? '', text: written }));
          }
        },
        stop.signal,
      );
      addMessage({ id: reply.messageId, role: 'assistant', reply }, reply.conversationId);
      const wanted = reply.blocks.find((b) => b.type === 'table' && b.download);
      if (wanted?.type === 'table')
        void tableToExcel(wanted, t('title')).then(() =>
          toast.success(t('excelReady', { name: wanted.fileName ?? '' })),
        );
    } catch (error) {
      if (stop.signal.aborted) {
        // Stopped by the user: keep what was written so far.
        if (written.trim())
          addMessage({
            id: `a_${Date.now()}`,
            role: 'assistant',
            reply: {
              conversationId: conversation.id ?? '',
              messageId: `stopped_${Date.now()}`,
              intent: 'STOPPED',
              blocks: [{ type: 'text', text: written.trim() }],
              trace: [],
              suggestions: [],
              engine: '',
            },
          });
        addMessage({ id: `s_${Date.now()}`, role: 'error', text: t('stopped') });
      } else
        addMessage({
          id: `e_${Date.now()}`,
          role: 'error',
          // The API's own reason when it gave one (too many attempts, service down …).
          text:
            isApiError(error) && i18n.exists(`errors:${error.code}`)
              ? t(`errors:${error.code}`)
              : t('error'),
        });
    } finally {
      stopRef.current = null;
      setLive(null);
    }
  };

  useEffect(() => () => stopRef.current?.abort(), []);

  const send = (q = text) => {
    const clean = q.trim();
    if (!clean || busy) return;
    setText('');
    void ask(clean);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const staffGroups: { key: string; items: [IconType, string][] }[] = [
    {
      key: 'ask',
      items: [
        [ClipboardList, t('examples.orders')],
        [ListDetails, t('examples.demand')],
        [Users, t('examples.notOrdered')],
        [Warehouse, t('examples.stock')],
        [Wallet, t('examples.dues')],
        [UserCheck, t('examples.distributors')],
      ],
    },
    {
      key: 'excel',
      items: [
        [ChartBar, t('examples.sales')],
        [Trophy, t('examples.top')],
        [FileSpreadsheet, t('examples.ordersExcel')],
        [FileSpreadsheet, t('examples.demandExcel')],
      ],
    },
    {
      key: 'write',
      items: [
        [Message, t('examples.reminder')],
        [MessageDots, t('examples.orderReminder')],
        [Clock, t('examples.notice')],
      ],
    },
    {
      key: 'jobs',
      items: [
        [Check, t('examples.confirm')],
        [Lock, t('examples.keepOpen')],
      ],
    },
  ];
  const myGroups: { key: string; items: [IconType, string][] }[] = [
    {
      key: 'mine',
      items: [
        [ClipboardList, t('examples.my.orders')],
        [Wallet, t('examples.my.dues')],
        [Truck, t('examples.my.slip')],
        [Tag, t('examples.my.prices')],
        [Box, t('examples.my.crates')],
      ],
    },
    {
      key: 'myJobs',
      items: [
        [Plus, t('examples.my.place')],
        [Repeat, t('examples.my.repeat')],
        [Edit, t('examples.my.change')],
        [Trash, t('examples.my.cancel')],
        [Cash, t('examples.my.pay')],
      ],
    },
  ];
  const groups = mine ? myGroups : staffGroups;
  const last = [...conversation.messages].reverse().find((m) => m.role === 'assistant');
  const empty = conversation.messages.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('title')}
        description={mine ? t('descriptionMine') : t('description')}
      />

      {/* Start again from anywhere in a long conversation: floats on this page only. */}
      {!empty ? (
        <button
          type="button"
          onClick={() => setConversation({ id: null, messages: [] })}
          disabled={busy}
          title={t('clear')}
          className="motion-rise fixed bottom-28 right-4 z-30 flex items-center gap-2 rounded-full bg-gradient-to-br from-primary-accent to-primary p-4 text-text-on-primary shadow-lg ring-4 ring-surface transition-transform hover:scale-105 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:scale-100 sm:right-8 sm:px-5 sm:py-3"
        >
          <Plus className="size-6 sm:size-5" aria-hidden />
          <span className="sr-only text-sm font-bold sm:not-sr-only">{t('clear')}</span>
        </button>
      ) : null}

      <Card className="flex min-h-[calc(100dvh-15rem)] flex-col overflow-hidden border-primary/15 p-0">
        <div
          className={cn(
            'flex-1 space-y-5 overflow-y-auto bg-gradient-to-b from-primary-tint/60 to-surface to-40% p-4 sm:p-6',
            // Room under the newest message so the floating button never covers it.
            !empty && 'pb-20 sm:pb-20',
          )}
          aria-live="polite"
        >
          {empty ? (
            <div className="mx-auto flex max-w-3xl flex-col items-center gap-5 py-6 text-center">
              <span className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-md">
                <Sparkles className="size-8" aria-hidden />
              </span>
              <div>
                <h2 className="font-display text-title text-text">{t('greeting', { name })}</h2>
                <p className="mt-1 text-sm text-text-muted">
                  {mine ? t('greetingHintMine') : t('greetingHint')}
                </p>
              </div>
              <div className="w-full space-y-5 text-left">
                {groups.map((g) => (
                  <section key={g.key} aria-labelledby={`ex-${g.key}`}>
                    <h3
                      id={`ex-${g.key}`}
                      className="mb-2 text-caption font-bold uppercase tracking-wide text-primary-text"
                    >
                      {t(`groups.${g.key}`)}
                    </h3>
                    <ul className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {g.items.map(([Icon, q]) => (
                        <li key={q}>
                          <button
                            type="button"
                            onClick={() => send(q)}
                            className="flex h-full w-full items-center gap-3 rounded-xl border border-primary/20 bg-gradient-to-br from-primary-soft to-surface p-3 text-left text-sm font-semibold text-text shadow-sm transition-shadow hover:shadow-md focus-visible:outline-primary"
                          >
                            <span
                              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary-accent to-primary text-text-on-primary"
                              aria-hidden
                            >
                              <Icon className="size-4.5" />
                            </span>
                            {q}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <p className="max-w-xl text-caption text-text-muted">{t('engineHint')}</p>
            </div>
          ) : (
            conversation.messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-text-on-primary shadow-sm">
                    <span className="sr-only">{t('you')}: </span>
                    {m.text}
                  </p>
                </div>
              ) : m.role === 'error' ? (
                <p
                  key={m.id}
                  role="alert"
                  className="flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-text"
                >
                  <AlertTriangle className="size-4 shrink-0" aria-hidden />
                  {m.text}
                </p>
              ) : (
                <AssistantMessage key={m.id} reply={m.reply} />
              ),
            )
          )}
          {live ? (
            <div className="flex items-start gap-3">
              <Avatar />
              <div className="flex min-w-0 max-w-4xl flex-1 flex-col gap-2">
                {live.text ? (
                  <p
                    aria-live="polite"
                    className="w-fit max-w-full whitespace-pre-wrap rounded-2xl rounded-tl-md bg-surface px-4 py-2.5 text-sm text-text shadow-sm ring-1 ring-border"
                  >
                    {live.text}
                    <span className="motion-caret" aria-hidden />
                  </p>
                ) : null}
                <span
                  role="status"
                  className="inline-flex w-fit items-center gap-2 rounded-full bg-primary-soft/60 px-3 py-1.5 text-caption font-semibold text-primary-text"
                >
                  <span className="flex gap-1" aria-hidden>
                    {[0, 1, 2].map((i) => (
                      <span
                        key={i}
                        className="size-1.5 animate-bounce rounded-full bg-primary"
                        style={{ animationDelay: `${i * 150}ms` }}
                      />
                    ))}
                  </span>
                  {live.status || t('thinking')}
                </span>
              </div>
            </div>
          ) : null}
          {last && !busy && last.reply.suggestions.length ? (
            <div className="flex flex-wrap gap-2 pl-12">
              {last.reply.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="rounded-full border border-primary/25 bg-surface px-3 py-1.5 text-caption font-semibold text-primary-text shadow-sm hover:bg-primary-soft focus-visible:outline-primary"
                >
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <div ref={endRef} />
        </div>

        <form
          className="flex items-end gap-2 border-t border-border bg-surface p-3 sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <Textarea
            rows={1}
            value={text}
            maxLength={1000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={t('placeholder')}
            aria-label={t('placeholder')}
            lang={i18n.language}
            className="max-h-40 min-h-11 flex-1 resize-none"
          />
          {busy ? (
            <Button
              type="button"
              variant="secondary"
              className="h-11"
              onClick={() => stopRef.current?.abort()}
            >
              <X aria-hidden />
              {t('stop')}
            </Button>
          ) : (
            <Button type="submit" className="h-11" disabled={!text.trim()}>
              <Send aria-hidden />
              {t('send')}
            </Button>
          )}
        </form>
      </Card>
    </div>
  );
}

function Avatar() {
  return (
    <span
      className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
      aria-hidden
    >
      <Sparkles className="size-4.5" />
    </span>
  );
}

function AssistantMessage({ reply }: { reply: AssistantReply }) {
  const { t } = useTranslation('assistant');
  return (
    <div className="flex items-start gap-3">
      <Avatar />
      <div className="flex min-w-0 max-w-4xl flex-1 flex-col gap-3">
        <span className="sr-only">{t('assistant')}:</span>
        {reply.blocks.map((b, i) =>
          // The opening text was already seen being written; the rest rises in, one after another.
          i === 0 && b.type === 'text' ? (
            <Block key={i} block={b} />
          ) : (
            <div key={i} className="motion-rise min-w-0" style={{ animationDelay: `${i * 70}ms` }}>
              <Block block={b} />
            </div>
          ),
        )}
        <details className="group text-caption text-text-muted">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-semibold hover:text-text">
            <ChevronDown
              className="size-3.5 transition-transform group-open:rotate-180"
              aria-hidden
            />
            {t('trace')}
          </summary>
          <ol className="mt-2 space-y-1 border-l-2 border-primary/30 pl-3">
            {reply.trace.map((s, i) => (
              <li key={i}>
                <b className="text-text-secondary">{s.step}:</b> {s.detail}
              </li>
            ))}
          </ol>
        </details>
      </div>
    </div>
  );
}

function Block({ block }: { block: AssistantBlock }) {
  const { t } = useTranslation('assistant');
  switch (block.type) {
    case 'text':
      return (
        <p className="w-fit max-w-full whitespace-pre-wrap rounded-2xl rounded-tl-md bg-surface px-4 py-2.5 text-sm text-text shadow-sm ring-1 ring-border">
          {block.text}
        </p>
      );
    case 'stats':
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {block.items.map((s) => (
            <div
              key={s.label}
              className={cn(
                'rounded-xl bg-gradient-to-br to-surface px-3 py-2.5 ring-1',
                TONE[s.tone],
              )}
            >
              <p className="text-caption font-semibold">{s.label}</p>
              <p className="font-display text-title tabular text-text">{s.value}</p>
            </div>
          ))}
        </div>
      );
    case 'table':
      return <TableBlock block={block} />;
    case 'chart':
      return <ChartBlock block={block} />;
    case 'link':
      return (
        <Button asChild variant="secondary" className="w-fit border border-primary/20">
          <Link to={block.to}>
            {block.label}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      );
    case 'action':
      return <ActionBlock block={block} />;
    case 'draft':
      return <DraftBlock block={block} />;
    case 'pay':
      return <PayBlock block={block} />;
    case 'document':
      return <DocumentBlock block={block} />;
    default:
      return t('error');
  }
}

/** DEC-074: pay through the assistant: the app's own payment window (UPI) opens. */
function PayBlock({ block }: { block: Extract<AssistantBlock, { type: 'pay' }> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className="w-fit" onClick={() => setOpen(true)}>
        <Cash aria-hidden />
        {block.label}
      </Button>
      <PaymentWindow open={open} onOpenChange={setOpen} orderId={block.orderId ?? undefined} />
    </>
  );
}

/** DEC-074: one of the system's documents, made here as on its own screen (a dispatch slip PDF). */
function DocumentBlock({ block }: { block: Extract<AssistantBlock, { type: 'document' }> }) {
  const { t, i18n } = useTranslation('assistant');
  const lang = useLanguage();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const tStock = i18n.getFixedT(lang, 'stock');
      if (block.kind === 'GRN' && block.grnId) {
        // As the GRN page makes it (DEC-064, DEC-065).
        const [g, list] = await Promise.all([
          grn.get(block.grnId),
          catalogueAdmin.products({
            page: 1,
            pageSize: 100,
            isActive: 'true',
            sort: 'sortOrder:asc',
          }),
        ]);
        const local = localizeGrn(g, grnProducts(list), lang, (code) =>
          tStock(`doc.uom.${code}`, { defaultValue: code }),
        );
        await downloadGrnPdf(local.grn, grnBookPage(local.grn, local.products), tStock);
        return;
      }
      if (!block.orderId) throw new Error('no order');
      const order = await orders.get(block.orderId);
      const slip = order.dispatchSlips.find((s) => s.id === block.slipId);
      if (!slip) throw new Error('slip not found');
      await downloadDispatchSlip(slip, lang, i18n.getFixedT(lang, 'adminOrders'), tStock);
    } catch {
      toast.error(t('documentFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button className="w-fit" onClick={() => void make()} disabled={busy}>
      <Download aria-hidden />
      {block.label}
    </Button>
  );
}

type TableData = Extract<AssistantBlock, { type: 'table' }>;

/** A reply's table as an Excel file, with the dairy's heading (as every other export). */
function tableToExcel(block: TableData, subtitle: string) {
  return saveExcel({
    fileName: block.fileName ?? 'assistant.xlsx',
    sheetName: block.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31),
    title: block.title,
    subtitle,
    columns: block.columns.map((c) => ({
      header: c.label,
      width: ['product', 'firm', 'owner'].includes(c.key) ? 34 : c.key === 'number' ? 20 : 16,
    })),
    rows: block.rows.map((r) => block.columns.map((c) => r[c.key] ?? '')),
  });
}

/** A message the assistant wrote: copy it, or open WhatsApp with it filled in. */
function DraftBlock({ block }: { block: Extract<AssistantBlock, { type: 'draft' }> }) {
  const { t } = useTranslation('assistant');
  const [copied, setCopied] = useState(false);
  const number = assistantWhatsAppNumber(block.to);
  const wa = `https://wa.me/${number ?? ''}?text=${encodeURIComponent(block.text)}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(block.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('error'));
    }
  };
  return (
    <div className="overflow-hidden rounded-xl bg-surface shadow-sm ring-1 ring-success/30">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-success-soft to-surface px-3 py-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-success-text">
          <Message className="size-4" aria-hidden />
          {block.title}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={copy}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? t('draft.copied') : t('draft.copy')}
          </Button>
          <Button size="sm" asChild>
            <a href={wa} target="_blank" rel="noopener noreferrer">
              <WhatsApp aria-hidden />
              {t('draft.whatsapp')}
            </a>
          </Button>
        </div>
      </div>
      <p className="whitespace-pre-wrap px-4 py-3 text-sm leading-relaxed text-text">
        {block.text}
      </p>
      <p className="border-t border-border bg-surface-muted px-4 py-1.5 text-caption text-text-muted">
        {t('draft.hint')}
      </p>
    </div>
  );
}

function TableBlock({ block }: { block: TableData }) {
  const { t } = useTranslation('assistant');
  const download = useMutation({ mutationFn: () => tableToExcel(block, t('title')) });
  return (
    <div className="overflow-hidden rounded-xl bg-surface shadow-sm ring-1 ring-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-primary-tint px-3 py-2">
        <p className="text-sm font-semibold text-primary-text">
          {block.title}{' '}
          <span className="font-normal text-text-muted">
            · {t('rows', { count: block.rows.length })}
          </span>
        </p>
        {block.fileName ? (
          <Button size="sm" loading={download.isPending} onClick={() => download.mutate()}>
            <FileSpreadsheet aria-hidden />
            {t('downloadExcel')}
          </Button>
        ) : null}
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface-muted text-caption text-text-muted">
            <tr>
              {block.columns.map((c) => (
                <th
                  key={c.key}
                  className={cn(
                    'px-3 py-2 font-semibold',
                    c.align === 'right' ? 'text-right' : 'text-left',
                  )}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {block.rows.map((r, i) => (
              <tr key={i} className="hover:bg-primary-soft/40">
                {block.columns.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      'px-3 py-2',
                      c.align === 'right' ? 'text-right tabular' : 'text-left',
                    )}
                  >
                    {r[c.key] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type ActionState = 'waiting' | 'done' | 'cancelled' | { failed: string };

function ActionBlock({ block }: { block: Extract<AssistantBlock, { type: 'action' }> }) {
  const { t } = useTranslation(['assistant', 'errors']);
  const queryClient = useQueryClient();
  const [state, setState] = useState<ActionState>('waiting');
  const run = useMutation({
    mutationFn: () => assistant.run(block, crypto.randomUUID()),
    onSuccess: () => {
      setState('done');
      // Everything the change might show up in.
      for (const key of [
        'orders',
        'dashboard',
        'accounts',
        'products',
        'notifications',
        'grns',
        'stock',
      ])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) =>
      setState({
        failed: isApiError(e) ? t(`errors:${e.code}`, { defaultValue: e.message }) : String(e),
      }),
  });
  const waiting = state === 'waiting';
  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl bg-surface shadow-sm ring-1',
        state === 'done'
          ? 'ring-success/40'
          : block.destructive
            ? 'ring-danger/35'
            : 'ring-warning/40',
      )}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-2 bg-gradient-to-r px-3 py-2',
          state === 'done'
            ? 'from-success-soft to-surface'
            : block.destructive
              ? 'from-danger-soft to-surface'
              : 'from-warning-soft to-surface',
        )}
      >
        <p className="font-display text-subheading text-text">{block.title}</p>
        <Badge tone={state === 'done' ? 'success' : waiting ? 'warning' : 'neutral'}>
          {state === 'done'
            ? t('action.done')
            : run.isPending
              ? t('action.confirming')
              : waiting
                ? t('action.waiting')
                : state === 'cancelled'
                  ? t('action.cancel')
                  : t('action.waiting')}
        </Badge>
      </div>
      <dl className="grid gap-x-6 gap-y-1.5 px-3 py-3 text-sm sm:grid-cols-[max-content_1fr]">
        {block.lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="text-text-muted">{l.label}</dt>
            <dd className="font-semibold text-text">{l.value}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-border px-3 py-2.5">
        {state === 'done' ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-success-text">
            <CheckFilled className="size-5 shrink-0" aria-hidden />
            {block.doneText}
          </p>
        ) : state === 'cancelled' ? (
          <p className="text-sm text-text-muted">{t('action.cancelled')}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={block.destructive ? 'destructive' : 'primary'}
              loading={run.isPending}
              onClick={() => run.mutate()}
            >
              {typeof state === 'object' ? <Refresh aria-hidden /> : <Check aria-hidden />}
              {block.confirmLabel}
            </Button>
            <Button
              variant="outline"
              disabled={run.isPending}
              onClick={() => setState('cancelled')}
            >
              <X aria-hidden />
              {t('action.cancel')}
            </Button>
            <span className="flex items-center gap-1 text-caption text-text-muted">
              <Lock className="size-3.5" aria-hidden />
              {t('action.safe')}
            </span>
            {typeof state === 'object' ? (
              <p role="alert" className="w-full text-sm text-danger-text">
                {t('action.failed', { message: state.failed })}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
