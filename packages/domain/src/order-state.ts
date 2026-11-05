import type { OrderStatus } from './enums';

/**
 * The order state machine (docs/WORKFLOWS.md §4). This is the single source of
 * truth: the API enforces it, and the clients use it to decide which actions
 * to show. Permission checks (who holds orders.confirm and so on) are applied
 * separately by the API; this module only answers "is the move legal".
 */

export type OrderActor = 'DISTRIBUTOR' | 'STAFF' | 'SYSTEM';

export const ORDER_ACTIONS = [
  'SUBMIT',
  'MODIFY',
  'CANCEL',
  'DELETE_DRAFT',
  'CONFIRM',
  'REJECT',
  'START_PROCESSING',
  'DISPATCH',
  'DELIVER',
] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

interface ActorRule {
  from: readonly OrderStatus[];
  /** Only allowed while the slot's cutoff has not passed. */
  beforeCutoffOnly?: boolean;
  /** Only allowed once the slot's cutoff has passed. */
  afterCutoffOnly?: boolean;
  /** A reason is mandatory. 'afterCutoff' means only when acting after the cutoff. */
  reason?: 'always' | 'afterCutoff';
}

interface ActionDefinition {
  /** Resulting status. null means the order is removed (draft deletion). */
  to: OrderStatus | null;
  actors: Partial<Record<OrderActor, ActorRule>>;
}

const DEFINITIONS: Record<OrderAction, ActionDefinition> = {
  SUBMIT: {
    to: 'SUBMITTED',
    actors: {
      DISTRIBUTOR: { from: ['DRAFT'], beforeCutoffOnly: true },
      STAFF: { from: ['DRAFT'], reason: 'afterCutoff' },
    },
  },
  MODIFY: {
    to: null, // status is unchanged; see resultingStatus()
    actors: {
      DISTRIBUTOR: { from: ['DRAFT', 'SUBMITTED'], beforeCutoffOnly: true },
      STAFF: { from: ['SUBMITTED', 'CONFIRMED'], reason: 'afterCutoff' },
    },
  },
  CANCEL: {
    to: 'CANCELLED',
    actors: {
      DISTRIBUTOR: { from: ['SUBMITTED'], beforeCutoffOnly: true },
      STAFF: { from: ['SUBMITTED', 'CONFIRMED', 'PROCESSING'], reason: 'always' },
    },
  },
  DELETE_DRAFT: {
    to: null,
    actors: {
      DISTRIBUTOR: { from: ['DRAFT'] },
    },
  },
  CONFIRM: {
    to: 'CONFIRMED',
    actors: {
      SYSTEM: { from: ['SUBMITTED'], afterCutoffOnly: true },
      STAFF: { from: ['SUBMITTED'] },
    },
  },
  REJECT: {
    to: 'REJECTED',
    actors: {
      STAFF: { from: ['SUBMITTED', 'CONFIRMED'], reason: 'always' },
    },
  },
  START_PROCESSING: {
    to: 'PROCESSING',
    actors: { STAFF: { from: ['CONFIRMED'] } },
  },
  DISPATCH: {
    to: 'DISPATCHED',
    actors: { STAFF: { from: ['PROCESSING'] } },
  },
  DELIVER: {
    to: 'DELIVERED',
    actors: { STAFF: { from: ['DISPATCHED'] } },
  },
};

export interface ActionContext {
  status: OrderStatus;
  actor: OrderActor;
  beforeCutoff: boolean;
  reason?: string | null;
}

export type ActionDecision =
  | { ok: true; to: OrderStatus | null }
  | {
      ok: false;
      code:
        'INVALID_STATUS_TRANSITION' | 'CUTOFF_PASSED' | 'CUTOFF_NOT_REACHED' | 'REASON_REQUIRED';
    };

function resultingStatus(action: OrderAction, current: OrderStatus): OrderStatus | null {
  if (action === 'MODIFY') return current;
  return DEFINITIONS[action].to;
}

function needsReason(rule: ActorRule, beforeCutoff: boolean): boolean {
  return rule.reason === 'always' || (rule.reason === 'afterCutoff' && !beforeCutoff);
}

/** Decides whether an actor may perform an action on an order in its current state. */
export function evaluateOrderAction(action: OrderAction, ctx: ActionContext): ActionDecision {
  const rule = DEFINITIONS[action].actors[ctx.actor];
  if (!rule || !rule.from.includes(ctx.status)) {
    return { ok: false, code: 'INVALID_STATUS_TRANSITION' };
  }
  if (rule.beforeCutoffOnly && !ctx.beforeCutoff) {
    return { ok: false, code: 'CUTOFF_PASSED' };
  }
  if (rule.afterCutoffOnly && ctx.beforeCutoff) {
    return { ok: false, code: 'CUTOFF_NOT_REACHED' };
  }
  if (needsReason(rule, ctx.beforeCutoff) && !ctx.reason?.trim()) {
    return { ok: false, code: 'REASON_REQUIRED' };
  }
  return { ok: true, to: resultingStatus(action, ctx.status) };
}

/** Actions available to an actor right now, ignoring the reason requirement. */
export function allowedOrderActions(
  status: OrderStatus,
  actor: OrderActor,
  beforeCutoff: boolean,
): OrderAction[] {
  return ORDER_ACTIONS.filter((action) => {
    const decision = evaluateOrderAction(action, {
      status,
      actor,
      beforeCutoff,
      reason: 'x',
    });
    return decision.ok;
  });
}

/** Whether an action requires the user to give a reason in the current situation. */
export function orderActionNeedsReason(
  action: OrderAction,
  actor: OrderActor,
  beforeCutoff: boolean,
): boolean {
  const rule = DEFINITIONS[action].actors[actor];
  return rule ? needsReason(rule, beforeCutoff) : false;
}

export type CycleSlotState = 'NOT_PLACED' | OrderStatus;

/**
 * Dashboard grouping (decision D-04): a cycle is "pending" while the
 * distributor has no order or only a draft for it.
 */
export function slotState(order: { status: OrderStatus } | null): CycleSlotState {
  if (!order || order.status === 'CANCELLED' || order.status === 'REJECTED') {
    return 'NOT_PLACED';
  }
  return order.status;
}

export function isSlotPending(state: CycleSlotState): boolean {
  return state === 'NOT_PLACED' || state === 'DRAFT';
}

/**
 * D-14: a delivered order waits for the distributor to accept it (confirm the
 * delivery arrived). While any such order is waiting, no new order can be placed.
 */
export function awaitsAcceptance(order: { status: string; acceptedAt: string | null }): boolean {
  return order.status === 'DELIVERED' && order.acceptedAt === null;
}

/**
 * DEC-049: the distributor can accept a delivery once it is dispatched; accepting
 * a dispatched order marks it delivered at what was sent. Only delivered orders
 * hold back new orders (awaitsAcceptance).
 */
export function canAcceptDelivery(order: { status: string; acceptedAt: string | null }): boolean {
  return (
    (order.status === 'DISPATCHED' || order.status === 'DELIVERED') && order.acceptedAt === null
  );
}
