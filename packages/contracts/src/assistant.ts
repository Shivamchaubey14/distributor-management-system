/**
 * The AI assistant (DEC-066): staff ask in plain English or Hindi ("How many
 * orders today?", "Give me tomorrow's demand sheet") and can ask it to do
 * things ("Confirm all submitted orders for tomorrow"). The reply is built
 * from blocks the web and mobile apps render: text, figures, tables (which
 * download as Excel), links into the app, and actions to confirm.
 *
 * The assistant never changes data by itself: a change comes back as an action
 * describing the normal API call; it runs only when the user presses Confirm,
 * with the user's own session and permissions, through the same endpoint the
 * screen would use (so the same checks, audit and notifications apply).
 *
 * Production (decided 30 Nov 2026): the Express API stays the one backend; the
 * model runs on the dairy's own server (Ollama, Qwen3 4B) behind a small Python
 * service using LangGraph for intent detection, reasoning and tool selection,
 * whose tools call this API. The demo answers from built-in rules over demo data.
 */
import { z } from 'zod';
import type { Permission } from './permissions';

export const assistantMessageInputSchema = z.object({
  /** Continue a conversation; omitted for the first message. */
  conversationId: z.string().min(1).max(64).optional(),
  text: z.string().trim().min(1, { error: 'validation.required' }).max(1000),
});
export type AssistantMessageInput = z.infer<typeof assistantMessageInputSchema>;

const tone = z.enum(['neutral', 'info', 'success', 'warning', 'danger']);

export const assistantBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({
    type: z.literal('stats'),
    items: z.array(
      z.object({ label: z.string(), value: z.string(), tone: tone.default('neutral') }),
    ),
  }),
  z.object({
    type: z.literal('table'),
    title: z.string(),
    columns: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        align: z.enum(['left', 'right']).default('left'),
      }),
    ),
    rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
    /** Offered as a Download Excel button: the file name to use. */
    fileName: z.string().nullable().default(null),
    /** The user asked for Excel: the file is made as soon as the reply arrives. */
    download: z.boolean().optional(),
  }),
  /**
   * A chart of the figures in the answer: bars for a ranking (products,
   * distributors), a line for a trend over dates. One value per point.
   */
  z.object({
    type: z.literal('chart'),
    kind: z.enum(['bar', 'line']),
    title: z.string(),
    /** How a value reads: money in rupees, or a plain count. */
    unit: z.enum(['money', 'count']).default('count'),
    points: z.array(z.object({ label: z.string(), value: z.number() })).max(60),
  }),
  z.object({ type: z.literal('link'), label: z.string(), to: z.string() }),
  /**
   * A message the assistant wrote (a payment reminder, a notice) for the user
   * to copy or share. Nothing is sent by the assistant.
   */
  z.object({
    type: z.literal('draft'),
    title: z.string(),
    text: z.string(),
    /** The recipient's mobile number, for "Send on WhatsApp"; none for a general notice. */
    to: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal('action'),
    id: z.string(),
    title: z.string(),
    /** What will change, line by line, so the user knows before confirming. */
    lines: z.array(z.object({ label: z.string(), value: z.string() })),
    /** The normal API call that makes the change. */
    request: z.object({
      method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']),
      path: z.string(),
      body: z.unknown().optional(),
      /** Sent as Idempotency-Key, for endpoints that take one. */
      idempotent: z.boolean().default(false),
    }),
    confirmLabel: z.string(),
    /** Shown once it is done. */
    doneText: z.string(),
    destructive: z.boolean().default(false),
  }),
  /**
   * DEC-074: pay through the assistant. The app opens its normal payment
   * window (UPI) for the order, or for the account's balance when orderId is
   * null; the assistant itself never records money.
   */
  z.object({
    type: z.literal('pay'),
    label: z.string(),
    /** Rupees, "1234.50": what is due now (the window works out the final figure). */
    amount: z.string(),
    orderId: z.number().int().positive().nullable(),
    orderNumber: z.string().nullable().default(null),
  }),
  /**
   * DEC-074: one of the system's own documents, made by the app as on its own
   * screen: a dispatch slip (DEC-071, orderId and slipId) or a goods received
   * note (grnId), as PDF.
   */
  z.object({
    type: z.literal('document'),
    kind: z.enum(['DISPATCH_SLIP', 'GRN']),
    label: z.string(),
    orderId: z.number().int().positive().nullable().default(null),
    slipId: z.number().int().positive().nullable().default(null),
    grnId: z.number().int().positive().nullable().default(null),
  }),
]);
export type AssistantBlock = z.infer<typeof assistantBlockSchema>;

export const assistantReplySchema = z.object({
  conversationId: z.string(),
  messageId: z.string(),
  /** What the assistant understood, e.g. ORDERS_SUMMARY. */
  intent: z.string(),
  blocks: z.array(assistantBlockSchema),
  /** How it got there: intent, the tools it used, what it found. */
  trace: z.array(z.object({ step: z.string(), detail: z.string() })),
  /** Follow-up questions to offer as chips. */
  suggestions: z.array(z.string()),
  /** Which model answered: the local model in production, built-in rules in the demo. */
  engine: z.string(),
});
export type AssistantReply = z.infer<typeof assistantReplySchema>;

/**
 * The answer as it is written (POST /assistant/messages/stream, Server-Sent
 * Events: each event's `data` is one of these). The app shows each step as it
 * happens, writes the opening text as it arrives, and shows the blocks when the
 * whole reply comes. `replace` swaps the text written so far (the model's
 * sentence failed the check against the facts, so the plain answer is shown).
 */
export const assistantStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), text: z.string() }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('replace'), text: z.string() }),
  z.object({ type: z.literal('reply'), reply: assistantReplySchema }),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string() }),
]);
export type AssistantStreamEvent = z.infer<typeof assistantStreamEventSchema>;

/** What the assistant can read and do, with the permission each needs (it never exceeds the user's). */
export const ASSISTANT_TOOLS: {
  name: string;
  kind: 'read' | 'write';
  permission: Permission;
  /**
   * DEC-074: who the tool is for. Unset: staff (their tools speak of every
   * distributor). DISTRIBUTOR: a distributor's own orders, account and slips.
   * ALL: both.
   */
  for?: 'DISTRIBUTOR' | 'ALL';
}[] = [
  { name: 'orders_summary', kind: 'read', permission: 'orders.view' },
  { name: 'demand_sheet', kind: 'read', permission: 'orders.view' },
  { name: 'not_ordered', kind: 'read', permission: 'orders.view' },
  { name: 'stock_register', kind: 'read', permission: 'stock.view' },
  { name: 'grn_list', kind: 'read', permission: 'grn.view' },
  { name: 'dues', kind: 'read', permission: 'accounts.view' },
  { name: 'distributor_account', kind: 'read', permission: 'accounts.view' },
  { name: 'product_price', kind: 'read', permission: 'prices.view' },
  { name: 'confirm_orders', kind: 'write', permission: 'orders.confirm' },
  { name: 'cancel_order', kind: 'write', permission: 'orders.fulfil' },
  { name: 'product_availability', kind: 'write', permission: 'products.manage' },
  { name: 'keep_window_open', kind: 'write', permission: 'orders.override' },
  { name: 'record_payment', kind: 'write', permission: 'accounts.payments.record' },
  { name: 'sales_report', kind: 'read', permission: 'reports.view' },
  { name: 'top_products', kind: 'read', permission: 'reports.view' },
  { name: 'order_status', kind: 'read', permission: 'orders.view' },
  { name: 'distributors_list', kind: 'read', permission: 'distributors.view' },
  { name: 'crates', kind: 'read', permission: 'crates.view' },
  { name: 'retailers', kind: 'read', permission: 'retailers.view' },
  // The dairy's set-up and administration, each with the permission of the screen it reads.
  { name: 'delivery_cycles', kind: 'read', permission: 'masters.view' },
  { name: 'non_delivery_days', kind: 'read', permission: 'masters.view' },
  { name: 'routes', kind: 'read', permission: 'masters.view' },
  { name: 'masters_info', kind: 'read', permission: 'masters.view' },
  { name: 'products_list', kind: 'read', permission: 'products.view' },
  { name: 'categories', kind: 'read', permission: 'products.view' },
  { name: 'order_windows', kind: 'read', permission: 'orders.view' },
  { name: 'pending_registrations', kind: 'read', permission: 'distributors.view' },
  { name: 'staff_users', kind: 'read', permission: 'users.view' },
  { name: 'recent_changes', kind: 'read', permission: 'audit.view' },
  { name: 'announcements', kind: 'read', permission: 'announcements.send' },
  // The wider picture: today at a glance, one distributor, the reports.
  { name: 'dashboard_today', kind: 'read', permission: 'dashboard.admin.view' },
  { name: 'distributor_details', kind: 'read', permission: 'distributors.view' },
  { name: 'run_report', kind: 'read', permission: 'reports.view' },
  // How the system works: from the documented workflows, for anyone who may use the assistant.
  { name: 'app_guide', kind: 'read', permission: 'assistant.use', for: 'ALL' },
  // Writing a message changes nothing; what goes into it needs its own permission.
  { name: 'draft_message', kind: 'read', permission: 'assistant.use' },
  // DEC-074: staff jobs and documents, each with the permission of the screen that does it.
  { name: 'order_step', kind: 'write', permission: 'orders.view' },
  { name: 'set_price', kind: 'write', permission: 'prices.manage' },
  { name: 'distributor_status', kind: 'write', permission: 'distributors.status' },
  { name: 'staff_user_status', kind: 'write', permission: 'users.manage' },
  { name: 'holiday', kind: 'write', permission: 'masters.manage' },
  { name: 'order_slips', kind: 'read', permission: 'orders.view' },
  { name: 'grn_document', kind: 'read', permission: 'grn.view' },
  // DEC-074: the distributor's own assistant, on their own orders, account, slips and crates.
  { name: 'my_orders', kind: 'read', permission: 'orders.view', for: 'DISTRIBUTOR' },
  { name: 'my_slips', kind: 'read', permission: 'orders.view', for: 'DISTRIBUTOR' },
  { name: 'my_account', kind: 'read', permission: 'accounts.view', for: 'DISTRIBUTOR' },
  { name: 'pay_now', kind: 'read', permission: 'accounts.view', for: 'DISTRIBUTOR' },
  { name: 'my_crates', kind: 'read', permission: 'crates.view', for: 'DISTRIBUTOR' },
  { name: 'my_retailers', kind: 'read', permission: 'retailers.view', for: 'DISTRIBUTOR' },
  { name: 'my_products', kind: 'read', permission: 'products.view', for: 'DISTRIBUTOR' },
  { name: 'place_order', kind: 'write', permission: 'orders.create', for: 'DISTRIBUTOR' },
  { name: 'change_order', kind: 'write', permission: 'orders.update', for: 'DISTRIBUTOR' },
  { name: 'cancel_my_order', kind: 'write', permission: 'orders.cancel', for: 'DISTRIBUTOR' },
];

/** DEC-074: the tools a user may use: their permissions, and staff or distributor tools by who they are. */
export function assistantToolsFor(
  permissions: readonly string[],
  userType: 'STAFF' | 'DISTRIBUTOR' | string,
): string[] {
  const side = userType === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : undefined;
  return ASSISTANT_TOOLS.filter(
    (t) => permissions.includes(t.permission) && (t.for === 'ALL' || t.for === side),
  ).map((t) => t.name);
}
