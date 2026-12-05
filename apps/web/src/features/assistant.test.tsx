import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AssistantBlock } from '@dms/contracts';
import { addDays, businessDateOf } from '@dms/domain';
import { assistant } from '@/lib/api';
import { answer } from '@/mocks/assistant';
import type { StoredOrder } from '@/mocks/orders-data';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';

const ADMIN = 2;
const OPS = 3;
const REPORTING = 4;
const SLOW = 30_000;
const today = () => businessDateOf(new Date());
const tomorrow = () => addDays(today(), 1);
const user = (id: number) => db().users.find((u) => u.id === id)!;
const ask = (text: string, id = ADMIN, lang: 'en' | 'hi' = 'en') => answer(user(id), text, lang);
const blockOf = <T extends AssistantBlock['type']>(blocks: AssistantBlock[], type: T) =>
  blocks.find((b) => b.type === type) as Extract<AssistantBlock, { type: T }> | undefined;

/** A submitted order for tomorrow, from Govind Kumar Traders. */
function submittedTomorrow(id = 96_001): StoredOrder {
  const now = new Date().toISOString();
  const order: StoredOrder = {
    id,
    orderNumber: `AM000000-${id}`,
    distributorId: 1,
    routeId: 1,
    cycleCode: 'AM',
    deliveryDate: tomorrow(),
    status: 'SUBMITTED',
    source: 'WEB',
    lines: [
      {
        id: id * 10,
        productId: 3,
        quantity: 56,
        unitPrice: '30.00',
        taxRate: '0',
        deliveredQuantity: null,
      },
    ],
    priceListVersion: 1,
    revision: 1,
    version: 1,
    cancelReason: null,
    rejectReason: null,
    overrideReason: null,
    submittedAt: now,
    createdAt: now,
    updatedAt: now,
    history: [],
  };
  db().orders = db().orders.filter((o) => o.id !== id);
  db().orders.push(order);
  return order;
}

describe('understanding questions (DEC-066)', () => {
  it('answers how many orders were placed today, with figures and a table', () => {
    const r = ask('How many orders today?');
    expect(r.intent).toBe('ORDERS_SUMMARY');
    expect(blockOf(r.blocks, 'stats')?.items[0]?.label).toBe('Orders');
    expect(r.trace.map((s) => s.step)).toContain('Tool');
  });

  it('gives the demand sheet for tomorrow, in English or Hindi', () => {
    submittedTomorrow();
    const en = ask('Give me the demand sheet for tomorrow');
    expect(en.intent).toBe('DEMAND_SHEET');
    const table = blockOf(en.blocks, 'table')!;
    expect(table.fileName).toBe(`demand-sheet-${tomorrow()}.xlsx`);
    expect(table.rows.length).toBeGreaterThan(0);
    const hi = ask('कल की डिमांड शीट दिखाओ', ADMIN, 'hi');
    expect(hi.intent).toBe('DEMAND_SHEET');
    expect(blockOf(hi.blocks, 'table')!.columns[0]!.label).toBe('उत्पाद');
    // Hinglish too.
    expect(ask('kal ki demand batao').intent).toBe('DEMAND_SHEET');
  });

  it('lists who has not ordered, stock, dues and prices', () => {
    expect(ask('Who has not ordered yet?').intent).toBe('NOT_ORDERED');
    expect(ask("What is today's closing stock?").intent).toBe('STOCK');
    expect(ask('Who owes money?').intent).toBe('DUES');
    expect(ask('Show the account of Govind Kumar Traders').intent).toBe('DISTRIBUTOR_ACCOUNT');
    const price = ask('Price of Full Cream Milk 500 ml');
    expect(price.intent).toBe('PRODUCT_PRICE');
    expect(blockOf(price.blocks, 'table')!.rows).toHaveLength(1);
  });

  it('says so when it does not understand, and offers what it can do', () => {
    const r = ask('Tell me a joke about cows');
    expect(r.intent).toBe('UNKNOWN');
    expect(r.suggestions.length).toBeGreaterThan(0);
  });
});

describe('doing jobs only after the user confirms (DEC-066)', () => {
  it('prepares confirming tomorrow’s submitted orders as an action', () => {
    const o = submittedTomorrow();
    const r = ask('Confirm all submitted orders for tomorrow');
    const action = blockOf(r.blocks, 'action')!;
    expect(action.request).toMatchObject({ method: 'POST', path: '/orders/transitions/bulk' });
    expect((action.request.body as { orderIds: number[] }).orderIds).toContain(o.id);
    // Nothing has changed yet.
    expect(db().orders.find((x) => x.id === o.id)!.status).toBe('SUBMITTED');
  });

  it('picks out the distributor and the time to keep ordering open', () => {
    const r = ask('Keep ordering open for Shiv Shakti Dairy until 6 pm');
    const action = blockOf(r.blocks, 'action')!;
    const body = action.request.body as { distributorId: number; until: string };
    const shiv = db().distributors.find((d) => d.firmName === 'Shiv Shakti Dairy')!;
    expect(body.distributorId).toBe(shiv.id);
    expect(new Date(body.until).toISOString()).toBe(
      new Date(`${today()}T18:00:00+05:30`).toISOString(),
    );
  });

  it('picks out the amount and mode of a payment', () => {
    const r = ask('Record a payment of ₹5,000 from Govind Kumar Traders by UPI');
    const action = blockOf(r.blocks, 'action')!;
    expect(action.request).toMatchObject({ path: '/accounts/1/payments', idempotent: true });
    expect(action.request.body).toMatchObject({ amount: '5000.00', mode: 'UPI', date: today() });
  });

  it('asks for a reason before cancelling, instead of making one up', () => {
    const o = submittedTomorrow();
    const without = ask(`Cancel order ${o.orderNumber}`);
    expect(blockOf(without.blocks, 'action')).toBeUndefined();
    expect(blockOf(without.blocks, 'text')!.text).toMatch(/Why should/);
    const withReason = ask(`Cancel order ${o.orderNumber} because the distributor asked`);
    expect(blockOf(withReason.blocks, 'action')!.request.body).toEqual({
      action: 'CANCEL',
      reason: 'the distributor asked',
    });
  });

  it('never does more than the user may', () => {
    // Operations cannot record payments; Reporting cannot confirm orders.
    expect(ask('Record a payment of ₹500 from Govind Kumar Traders', OPS).intent).toBe(
      'NOT_ALLOWED',
    );
    expect(ask('Confirm all submitted orders for tomorrow', REPORTING).intent).toBe('NOT_ALLOWED');
  });
});

describe('the assistant page', () => {
  it(
    'answers in the conversation and confirms orders only when the user presses Confirm',
    async () => {
      const u = userEvent.setup();
      const o = submittedTomorrow(96_002);
      sessionStorage.clear();
      issueSession(ADMIN);
      await renderApp('/admin/assistant');
      expect(await screen.findByRole('heading', { name: 'AI assistant' })).toBeInTheDocument();
      await u.click(
        screen.getByRole('button', { name: 'Confirm all submitted orders for tomorrow' }),
      );
      const confirm = await screen.findByRole(
        'button',
        { name: /^Confirm \d+ orders$/ },
        { timeout: 10_000 },
      );
      expect(db().orders.find((x) => x.id === o.id)!.status).toBe('SUBMITTED');
      await u.click(confirm);
      expect(
        await screen.findByText(/are confirmed and the distributors are told/),
      ).toBeInTheDocument();
      await waitFor(() => expect(db().orders.find((x) => x.id === o.id)!.status).toBe('CONFIRMED'));

      // A question typed in, answered with a table.
      await u.type(
        screen.getByRole('textbox', { name: /Ask anything/ }),
        'Who has not ordered yet?{Enter}',
      );
      expect(
        await screen.findByText(/^Not ordered yet/, {}, { timeout: 10_000 }),
      ).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'lets an action be turned down, changing nothing',
    async () => {
      const u = userEvent.setup();
      sessionStorage.clear();
      issueSession(ADMIN);
      await renderApp('/admin/assistant');
      await u.type(
        await screen.findByRole('textbox', { name: /Ask anything/ }),
        'Keep ordering open for Shiv Shakti Dairy until 6 pm{Enter}',
      );
      const card = (await screen.findByText('Keep ordering open', {}, { timeout: 10_000 })).closest(
        'div.overflow-hidden',
      ) as HTMLElement;
      const before = db().windowExtensions.length;
      await u.click(within(card).getByRole('button', { name: "Don't do it" }));
      expect(await screen.findByText('Cancelled. Nothing was changed.')).toBeInTheDocument();
      expect(db().windowExtensions.length).toBe(before);
    },
    SLOW,
  );

  it(
    'starts a new conversation from the floating button',
    async () => {
      const u = userEvent.setup();
      sessionStorage.clear();
      issueSession(ADMIN);
      await renderApp('/admin/assistant');
      // Nothing to start again from yet.
      await screen.findByRole('heading', { name: 'AI assistant' });
      expect(screen.queryByRole('button', { name: 'New conversation' })).toBeNull();
      await u.type(
        screen.getByRole('textbox', { name: /Ask anything/ }),
        'How many orders today?{Enter}',
      );
      const fresh = await screen.findByRole(
        'button',
        { name: 'New conversation' },
        { timeout: 10_000 },
      );
      await waitFor(() => expect(fresh).toBeEnabled(), { timeout: 10_000 });
      await u.click(fresh);
      expect(await screen.findByText(/^Namaste/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'New conversation' })).toBeNull();
    },
    SLOW,
  );

  it(
    'is refused to a user without the assistant',
    async () => {
      issueSession(5); // Dispatcher
      await renderApp('/admin');
      const error = await assistant
        .send({ text: 'How many orders today?' })
        .catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'FORBIDDEN' });
    },
    SLOW,
  );
});

describe('AI assistant: reports, Excel and messages (DEC-066)', () => {
  it('reports sales for a period, by product and distributor', () => {
    const o = submittedTomorrow(96_101);
    o.status = 'DELIVERED';
    o.deliveryDate = today();
    const r = ask('Sales report for this week');
    expect(r.intent).toBe('SALES_REPORT');
    const tables = r.blocks.filter((b) => b.type === 'table');
    expect(tables).toHaveLength(2);
    expect(blockOf(r.blocks, 'stats')?.items[0]?.label).toBe('Sales value');
  });

  it('draws sales by product as a chart, in rupees', () => {
    const o = submittedTomorrow(96_103);
    o.status = 'DELIVERED';
    o.deliveryDate = today();
    o.lines.push({
      ...o.lines[0]!,
      id: o.lines[0]!.id + 1,
      productId: 8,
      quantity: 10,
      unitPrice: '58.00',
    });
    const r = ask('Sales report for today');
    const chart = blockOf(r.blocks, 'chart')!;
    expect(chart).toMatchObject({ kind: 'bar', unit: 'money' });
    const byProduct = blockOf(r.blocks, 'table')!.rows;
    expect(chart.points).toHaveLength(Math.min(10, byProduct.length));
    // ₹30 × 56 pouches.
    expect(chart.points.some((p) => p.value >= 1680)).toBe(true);
  });

  it('ranks the top products and shows one order by its number', () => {
    const o = submittedTomorrow(96_102);
    expect(ask('Top 3 products this month').intent).toMatch(/TOP_PRODUCTS/);
    const r = ask(`What is the status of order ${o.orderNumber}?`);
    expect(r.intent).toBe('ORDER_STATUS');
    expect(blockOf(r.blocks, 'stats')?.items[0]?.value).toBe('Submitted');
    expect(blockOf(r.blocks, 'table')?.rows[0]?.ordered).toBe(56);
  });

  it('lists distributors, with a route when named', () => {
    const all = ask('List all distributors');
    expect(all.intent).toBe('DISTRIBUTORS');
    expect(blockOf(all.blocks, 'table')!.rows.length).toBeGreaterThan(1);
  });

  it('makes the Excel file at once when asked', () => {
    submittedTomorrow(96_103);
    const r = ask('Give me the demand sheet for tomorrow in Excel');
    const table = r.blocks.find((b) => b.type === 'table' && b.download);
    expect(table).toBeTruthy();
    expect(blockOf(r.blocks, 'text')?.text).toMatch(/Excel file is ready/);
    expect(
      ask('Give me the demand sheet for tomorrow').blocks.some(
        (b) => b.type === 'table' && b.download,
      ),
    ).toBe(false);
  });

  it('writes messages, never sends them, and keeps to the user’s access', () => {
    submittedTomorrow(96_104);
    const notice = ask('Write a notice that ordering closes at 3:30 pm');
    const draft = blockOf(notice.blocks, 'draft')!;
    expect(draft.text).toMatch(/close at 3:30 pm/);
    expect(draft.to).toBeNull();
    const hindi = ask('Write a notice that ordering closes, in Hindi');
    expect(blockOf(hindi.blocks, 'draft')!.text).toMatch(/सूचना/);
    const reminder = ask('Draft a message to distributors who have not ordered');
    expect(reminder.blocks.filter((b) => b.type === 'draft').length).toBeGreaterThan(0);
    // A payment reminder needs the accounts: without accounts.view it is refused.
    const ops = db().roles.find((r) => r.code === 'OPS_STAFF')!;
    const before = [...ops.permissions];
    ops.permissions = before.filter((x) => x !== 'accounts.view');
    try {
      expect(ask('Write a payment reminder for Govind Kumar Traders', OPS).intent).toBe(
        'NOT_ALLOWED',
      );
    } finally {
      ops.permissions = before;
    }
  });

  it(
    'gives a distributor their own assistant, with their own examples (DEC-074)',
    async () => {
      sessionStorage.clear();
      const me = db().users.find((x) => x.userType === 'DISTRIBUTOR')!;
      issueSession(me.id);
      await renderApp('/app/assistant');
      expect(await screen.findByRole('heading', { name: 'AI assistant' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Repeat my last order' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'I want to pay' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Confirm all submitted orders for tomorrow' }),
      ).not.toBeInTheDocument();
      // The demo has no assistant server behind a distributor's questions.
      expect(ask('show my orders', me.id).blocks[0]).toMatchObject({ type: 'text' });
      expect(ask('show my orders', me.id).intent).toBe('HELP');
    },
    SLOW,
  );
});
