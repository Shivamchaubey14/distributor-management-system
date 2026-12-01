import { describe, expect, it } from 'vitest';
import {
  assistantAmount,
  assistantByDelivery,
  assistantDate,
  assistantMatchName,
  assistantMatchProducts,
  assistantOrderNumber,
  assistantPaymentMode,
  assistantReason,
  assistantTime,
  detectAssistantTool,
} from './assistant';

const TODAY = '2026-11-30';

describe('what the assistant is asked (DEC-066)', () => {
  it('finds the job or question, in English, Hindi and Hinglish', () => {
    expect(detectAssistantTool('How many orders today?')).toBe('orders_summary');
    expect(detectAssistantTool('Give me the demand sheet for tomorrow')).toBe('demand_sheet');
    // Whole words only: "crates" contains "rate" but is not about prices.
    expect(detectAssistantTool('how many crates do the shops have')).not.toBe('product_price');
    expect(detectAssistantTool('what is the rate of paneer')).toBe('product_price');
    expect(detectAssistantTool('paneer ka rate kya hai')).toBe('product_price');
    expect(detectAssistantTool('कल की डिमांड शीट दिखाओ')).toBe('demand_sheet');
    expect(detectAssistantTool('kal ki demand batao')).toBe('demand_sheet');
    expect(detectAssistantTool('Who has not ordered yet?')).toBe('not_ordered');
    // Asking for a message about them is a message, not the list.
    expect(
      detectAssistantTool('jin distributor ne order nahi lagaya hai unke liye soochna likhen'),
    ).toBe('draft_message');
    expect(detectAssistantTool('suchna likho ki kal delivery late hogi')).toBe('draft_message');
    expect(detectAssistantTool('जिन्होंने ऑर्डर नहीं किया उनके लिए सूचना लिखें')).toBe('draft_message');
    // Asking about the window is a question; keeping it open needs a word that asks for it.
    expect(detectAssistantTool('is the ordering window open')).not.toBe('keep_window_open');
    expect(detectAssistantTool('Govind ke liye window khula rakho')).toBe('keep_window_open');
    expect(detectAssistantTool('extend the window for Govind till 6 pm')).toBe('keep_window_open');
    expect(detectAssistantTool('Confirm all submitted orders for tomorrow')).toBe('confirm_orders');
    expect(detectAssistantTool('Record a payment of ₹500 from Govind')).toBe('record_payment');
    expect(detectAssistantTool('Keep ordering open for Shiv Shakti until 6')).toBe(
      'keep_window_open',
    );
    expect(detectAssistantTool('किस पर बकाया है?')).toBe('dues');
    expect(detectAssistantTool('Tell me a joke about cows')).toBeNull();
  });

  it('reads dates', () => {
    expect(assistantDate('orders today', TODAY)).toBe('2026-11-30');
    expect(assistantDate('demand for tomorrow', TODAY)).toBe('2026-12-01');
    expect(assistantDate('कल की डिमांड', TODAY)).toBe('2026-12-01');
    expect(assistantDate('day after tomorrow', TODAY)).toBe('2026-12-02');
    expect(assistantDate('orders on 28/11', TODAY)).toBe('2026-11-28');
    expect(assistantDate('orders on 5 dec', TODAY)).toBe('2026-12-05');
    expect(assistantDate('orders', TODAY)).toBeNull();
    expect(assistantByDelivery('orders for tomorrow')).toBe(true);
    expect(assistantByDelivery('orders today')).toBe(false);
  });

  it('reads amounts, times, order numbers, reasons and payment modes', () => {
    expect(assistantAmount('payment of ₹5,000 from X')).toBe(5000);
    expect(assistantAmount('got 1200 rupees')).toBe(1200);
    expect(assistantAmount('no amount here')).toBeNull();
    expect(assistantTime('until 6 pm')).toBe('18:00');
    expect(assistantTime('till 6:30')).toBe('18:30');
    expect(assistantTime('7 बजे तक')).toBe('19:00');
    expect(assistantTime('until 9 am')).toBe('09:00');
    expect(assistantOrderNumber('cancel am261201-000123 please')).toBe('AM261201-000123');
    expect(assistantReason('Cancel it because the distributor asked')).toBe(
      'the distributor asked',
    );
    expect(assistantReason('Cancel it')).toBeNull();
    expect(assistantPaymentMode('paid by UPI')).toBe('UPI');
    expect(assistantPaymentMode('in cash')).toBe('CASH');
  });

  it('finds who and what is named', () => {
    const people = [
      { id: 1, code: 'SD10001', names: ['Govind Kumar Traders', 'Govind Kumar'] },
      { id: 4, code: 'SD10002', names: ['Shiv Shakti Dairy', 'Rajesh Tiwari'] },
      { id: 2, code: 'SD10003', names: ['Sharma Dairy Agency', 'Ramesh Sharma'] },
    ];
    expect(assistantMatchName('keep it open for shiv shakti dairy', people)?.id).toBe(4);
    expect(assistantMatchName('payment from SD10003', people)?.id).toBe(2);
    // "Dairy" alone names nobody.
    expect(assistantMatchName('the dairy', people)).toBeNull();
    const products = [
      { id: 1, nameEn: 'Full Cream Milk', nameHi: 'फुल क्रीम दूध', packSize: '500' },
      { id: 2, nameEn: 'Full Cream Milk', nameHi: 'फुल क्रीम दूध', packSize: '6' },
      { id: 3, nameEn: 'Paneer', nameHi: 'पनीर', packSize: '200' },
    ];
    expect(
      assistantMatchProducts('price of full cream milk 500 ml', products).map((p) => p.id),
    ).toEqual([1]);
    expect(assistantMatchProducts('price of full cream milk', products).map((p) => p.id)).toEqual([
      1, 2,
    ]);
    expect(assistantMatchProducts('पनीर की कीमत', products).map((p) => p.id)).toEqual([3]);
  });
});

describe('reports, Excel and messages (DEC-066)', () => {
  it('finds the new questions and the message writer', async () => {
    const { detectAssistantTool: d } = await import('./assistant');
    expect(d('Sales report for this month')).toBe('sales_report');
    expect(d('इस महीने की बिक्री')).toBe('sales_report');
    expect(d('Top 5 products this week')).toBe('top_products');
    expect(d('Status of order AM261201-002003')).toBe('order_status');
    expect(d('Cancel order AM261201-002003 because asked')).toBe('cancel_order');
    expect(d('List distributors on Ayodhya route')).toBe('distributors_list');
    expect(d('Write a payment reminder for Govind Kumar Traders')).toBe('draft_message');
    expect(d('Draft a message to distributors who have not ordered')).toBe('draft_message');
    expect(d('Record a payment of ₹500 from Govind')).toBe('record_payment');
    expect(d('How many orders today?')).toBe('orders_summary');
  });

  it('reads periods (weeks start on Monday)', async () => {
    const { assistantPeriod: p, assistantPeriodLabel: label } = await import('./assistant');
    // 30 Nov 2026 is a Monday.
    expect(p('sales this week', TODAY)).toMatchObject({ from: '2026-11-30', to: '2026-11-30' });
    expect(p('sales last week', TODAY)).toMatchObject({ from: '2026-11-23', to: '2026-11-29' });
    expect(p('sales this month', TODAY)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(p('sales last month', TODAY)).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
    expect(p('sales in the last 7 days', TODAY)).toMatchObject({ from: '2026-11-24', to: TODAY });
    expect(p('sales yesterday', TODAY)).toMatchObject({ key: 'yesterday', from: '2026-11-29' });
    expect(p('sales', TODAY).key).toBe('thisMonth');
    expect(label(p('sales last week', TODAY), 'hi')).toBe('पिछले सप्ताह');
  });

  it('adds up sales by product, distributor and route', async () => {
    const { assistantSales } = await import('./assistant');
    const s = assistantSales(
      [
        {
          distributorId: 1,
          routeId: 1,
          status: 'DELIVERED',
          deliveryDate: '2026-11-29',
          lines: [
            { productId: 3, quantity: 10, sent: 8, unitPrice: '30.00' },
            { productId: 1, quantity: 5, unitPrice: '25.50' },
          ],
        },
        {
          distributorId: 2,
          routeId: 2,
          status: 'CANCELLED',
          deliveryDate: '2026-11-29',
          lines: [{ productId: 3, quantity: 99, unitPrice: '30.00' }],
        },
        {
          distributorId: 2,
          routeId: 2,
          status: 'CONFIRMED',
          deliveryDate: '2026-11-30',
          lines: [{ productId: 3, quantity: 4, unitPrice: '30.00' }],
        },
        {
          distributorId: 3,
          routeId: 1,
          status: 'DELIVERED',
          deliveryDate: '2026-10-31',
          lines: [{ productId: 3, quantity: 50, unitPrice: '30.00' }],
        },
      ],
      { from: '2026-11-01', to: '2026-11-30' },
    );
    expect(s.orders).toBe(2);
    expect(s.pieces).toBe(17);
    expect(s.value).toBe(8 * 3000 + 5 * 2550 + 4 * 3000);
    expect(s.byProduct[0]).toEqual({ productId: 3, pieces: 12, value: 36000 });
    expect(s.byDistributor.map((x) => x.distributorId)).toEqual([1, 2]);
  });

  it('knows when Excel is wanted and writes messages in the asked language', async () => {
    const m = await import('./assistant');
    expect(m.assistantWantsExcel('Give me the demand sheet in Excel')).toBe(true);
    expect(m.assistantWantsExcel('Give me the demand sheet')).toBe(false);
    expect(m.assistantTopN('top 10 products')).toBe(10);
    expect(m.assistantTopN('best selling products')).toBe(5);
    expect(m.assistantDraftKind('write a payment reminder')).toBe('payment');
    expect(m.assistantDraftKind('draft a message to those who have not ordered')).toBe('order');
    expect(m.assistantDraftKind('write a notice that paneer is unavailable')).toBe('unavailable');
    expect(m.assistantDraftKind('write a notice that ordering closes at 3:30')).toBe('window');
    expect(m.assistantDraftLang('write it in Hindi', 'en')).toBe('hi');
    const en = m.draftPaymentReminder({
      lang: 'en',
      name: 'Govind Kumar',
      amount: '₹9,145.40',
      asOf: '30 Nov',
    });
    expect(en).toContain('₹9,145.40');
    expect(en).toContain('Shwetdhara Dairy');
    expect(
      m.draftPaymentReminder({ lang: 'hi', name: 'गोविंद', amount: '₹1', asOf: '30 नव' }),
    ).toContain('बकाया');
  });
});
