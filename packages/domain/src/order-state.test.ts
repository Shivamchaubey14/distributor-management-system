import { describe, expect, it } from 'vitest';
import { ORDER_STATUSES, type OrderStatus } from './enums';
import {
  allowedOrderActions,
  evaluateOrderAction,
  isSlotPending,
  orderActionNeedsReason,
  slotState,
} from './order-state';

describe('distributor actions', () => {
  it('submits a draft only before cutoff', () => {
    expect(
      evaluateOrderAction('SUBMIT', { status: 'DRAFT', actor: 'DISTRIBUTOR', beforeCutoff: true }),
    ).toEqual({
      ok: true,
      to: 'SUBMITTED',
    });
    expect(
      evaluateOrderAction('SUBMIT', { status: 'DRAFT', actor: 'DISTRIBUTOR', beforeCutoff: false }),
    ).toEqual({
      ok: false,
      code: 'CUTOFF_PASSED',
    });
  });

  it('modifies and cancels a submitted order before cutoff only', () => {
    expect(allowedOrderActions('SUBMITTED', 'DISTRIBUTOR', true)).toEqual(['MODIFY', 'CANCEL']);
    expect(allowedOrderActions('SUBMITTED', 'DISTRIBUTOR', false)).toEqual([]);
  });

  it('keeps status unchanged on modify', () => {
    expect(
      evaluateOrderAction('MODIFY', {
        status: 'SUBMITTED',
        actor: 'DISTRIBUTOR',
        beforeCutoff: true,
      }),
    ).toEqual({
      ok: true,
      to: 'SUBMITTED',
    });
  });

  it('cannot touch confirmed or later orders', () => {
    for (const status of [
      'CONFIRMED',
      'PROCESSING',
      'DISPATCHED',
      'DELIVERED',
      'CANCELLED',
      'REJECTED',
    ] as const) {
      expect(allowedOrderActions(status, 'DISTRIBUTOR', true)).toEqual([]);
    }
  });

  it('can never confirm, reject or fulfil', () => {
    for (const action of [
      'CONFIRM',
      'REJECT',
      'START_PROCESSING',
      'DISPATCH',
      'DELIVER',
    ] as const) {
      for (const status of ORDER_STATUSES) {
        expect(
          evaluateOrderAction(action, { status, actor: 'DISTRIBUTOR', beforeCutoff: true }).ok,
        ).toBe(false);
      }
    }
  });
});

describe('system auto-confirmation (D-04)', () => {
  it('confirms submitted orders only once the cutoff has passed', () => {
    expect(
      evaluateOrderAction('CONFIRM', { status: 'SUBMITTED', actor: 'SYSTEM', beforeCutoff: false }),
    ).toEqual({
      ok: true,
      to: 'CONFIRMED',
    });
    expect(
      evaluateOrderAction('CONFIRM', { status: 'SUBMITTED', actor: 'SYSTEM', beforeCutoff: true }),
    ).toEqual({
      ok: false,
      code: 'CUTOFF_NOT_REACHED',
    });
  });

  it('is idempotent: re-running on a confirmed order is rejected, not applied twice', () => {
    expect(
      evaluateOrderAction('CONFIRM', { status: 'CONFIRMED', actor: 'SYSTEM', beforeCutoff: false })
        .ok,
    ).toBe(false);
  });
});

describe('staff actions', () => {
  it('may confirm early', () => {
    expect(
      evaluateOrderAction('CONFIRM', { status: 'SUBMITTED', actor: 'STAFF', beforeCutoff: true }),
    ).toEqual({
      ok: true,
      to: 'CONFIRMED',
    });
  });

  it('must give a reason to reject', () => {
    expect(
      evaluateOrderAction('REJECT', { status: 'SUBMITTED', actor: 'STAFF', beforeCutoff: true }),
    ).toEqual({
      ok: false,
      code: 'REASON_REQUIRED',
    });
    expect(
      evaluateOrderAction('REJECT', {
        status: 'CONFIRMED',
        actor: 'STAFF',
        beforeCutoff: false,
        reason: 'Duplicate',
      }),
    ).toEqual({ ok: true, to: 'REJECTED' });
  });

  it('cannot reject once processing has started', () => {
    expect(
      evaluateOrderAction('REJECT', {
        status: 'PROCESSING',
        actor: 'STAFF',
        beforeCutoff: false,
        reason: 'x',
      }),
    ).toEqual({ ok: false, code: 'INVALID_STATUS_TRANSITION' });
  });

  it('needs a reason to modify only after cutoff', () => {
    expect(orderActionNeedsReason('MODIFY', 'STAFF', true)).toBe(false);
    expect(orderActionNeedsReason('MODIFY', 'STAFF', false)).toBe(true);
    expect(orderActionNeedsReason('CANCEL', 'STAFF', true)).toBe(true);
  });

  it('moves through fulfilment in order', () => {
    const path: [OrderStatus, 'START_PROCESSING' | 'DISPATCH' | 'DELIVER', OrderStatus][] = [
      ['CONFIRMED', 'START_PROCESSING', 'PROCESSING'],
      ['PROCESSING', 'DISPATCH', 'DISPATCHED'],
      ['DISPATCHED', 'DELIVER', 'DELIVERED'],
    ];
    for (const [from, action, to] of path) {
      expect(
        evaluateOrderAction(action, { status: from, actor: 'STAFF', beforeCutoff: false }),
      ).toEqual({ ok: true, to });
    }
    expect(
      evaluateOrderAction('DISPATCH', { status: 'CONFIRMED', actor: 'STAFF', beforeCutoff: false })
        .ok,
    ).toBe(false);
  });

  it('treats delivered, cancelled and rejected as terminal', () => {
    for (const status of ['DELIVERED', 'CANCELLED', 'REJECTED'] as const) {
      expect(allowedOrderActions(status, 'STAFF', false)).toEqual([]);
      expect(allowedOrderActions(status, 'SYSTEM', false)).toEqual([]);
    }
  });
});

describe('dashboard slot state (Pending = not placed or draft)', () => {
  it('groups correctly', () => {
    expect(isSlotPending(slotState(null))).toBe(true);
    expect(isSlotPending(slotState({ status: 'DRAFT' }))).toBe(true);
    expect(isSlotPending(slotState({ status: 'CANCELLED' }))).toBe(true);
    expect(isSlotPending(slotState({ status: 'SUBMITTED' }))).toBe(false);
    expect(slotState({ status: 'CONFIRMED' })).toBe('CONFIRMED');
  });
});

describe('delivery acceptance (D-14)', () => {
  it('waits only for delivered orders that are not yet accepted', async () => {
    const { awaitsAcceptance } = await import('./order-state');
    expect(awaitsAcceptance({ status: 'DELIVERED', acceptedAt: null })).toBe(true);
    expect(awaitsAcceptance({ status: 'DELIVERED', acceptedAt: '2026-11-22T06:00:00Z' })).toBe(
      false,
    );
    // Orders still on the way do not hold up the next order.
    expect(awaitsAcceptance({ status: 'DISPATCHED', acceptedAt: null })).toBe(false);
    expect(awaitsAcceptance({ status: 'CONFIRMED', acceptedAt: null })).toBe(false);
    const { canAcceptDelivery } = await import('./order-state');
    expect(canAcceptDelivery({ status: 'DISPATCHED', acceptedAt: null })).toBe(true);
    expect(canAcceptDelivery({ status: 'DELIVERED', acceptedAt: null })).toBe(true);
    expect(canAcceptDelivery({ status: 'DISPATCHED', acceptedAt: '2026-11-22T06:00:00Z' })).toBe(
      false,
    );
    expect(canAcceptDelivery({ status: 'CONFIRMED', acceptedAt: null })).toBe(false);
  });
});
