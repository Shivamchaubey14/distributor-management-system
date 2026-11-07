import { z } from 'zod';
import {
  MAX_LINE_QUANTITY,
  ORDER_ACTIONS,
  ORDER_PAYMENT_STATUSES,
  ORDER_SOURCES,
  ORDER_STATUSES,
} from '@dms/domain';
import {
  businessDateSchema,
  idSchema,
  moneySchema,
  pageQuerySchema,
  reasonSchema,
  timestampSchema,
} from './common';
import { vehicleNoSchema } from './grn';
import { signatureSchema } from './signature';

export const orderStatusSchema = z.enum(ORDER_STATUSES);

/**
 * The ordering window a distributor is in now (DEC-057): open from opensAt
 * until closesAt (the 15:30 cutoff, or later when the dairy opened it longer
 * for this distributor), else not yet open for the next delivery date.
 */
export const orderWindowSchema = z.object({
  deliveryDate: businessDateSchema,
  cycleCode: z.string(),
  opensAt: timestampSchema,
  cutoffAt: timestampSchema,
  closesAt: timestampSchema,
  state: z.enum(['NOT_YET_OPEN', 'OPEN']),
  /** Kept open past the cutoff for this distributor by the dairy. */
  extended: z.boolean(),
});
export type OrderWindowInfo = z.infer<typeof orderWindowSchema>;

/** The dairy keeping one distributor's window open past the cutoff (orders.override, DEC-057). */
export const windowExtensionSchema = z.object({
  id: idSchema,
  distributorId: idSchema,
  distributorName: z.string(),
  distributorCode: z.string().nullable(),
  deliveryDate: businessDateSchema,
  cycleCode: z.string(),
  until: timestampSchema,
  reason: z.string(),
  createdBy: z.string(),
  createdAt: timestampSchema,
  /** Set when the dairy closed it again before it ran out. */
  revokedAt: timestampSchema.nullable(),
});
export type WindowExtension = z.infer<typeof windowExtensionSchema>;

export const windowExtensionInputSchema = z.object({
  distributorId: idSchema,
  deliveryDate: businessDateSchema,
  cycleCode: z.string().min(1).max(20).default('AM'),
  until: timestampSchema,
  reason: reasonSchema,
});
export type WindowExtensionInput = z.input<typeof windowExtensionInputSchema>;

/** Staff view of one delivery's order window: who has ordered, who was kept open (DEC-057). */
export const orderWindowBoardSchema = z.object({
  window: orderWindowSchema
    .extend({ state: z.enum(['NOT_YET_OPEN', 'OPEN', 'CLOSED']) })
    .nullable(),
  distributors: z.array(
    z.object({
      id: idSchema,
      code: z.string().nullable(),
      firmName: z.string(),
      routeId: idSchema.nullable(),
      ordered: z.boolean(),
      orderId: idSchema.nullable(),
      orderStatus: orderStatusSchema.nullable(),
      /** This distributor's closing time (the cutoff, or their extension). */
      closesAt: timestampSchema,
      open: z.boolean(),
      extension: windowExtensionSchema.nullable(),
    }),
  ),
  extensions: z.array(windowExtensionSchema),
});
export type OrderWindowBoard = z.infer<typeof orderWindowBoardSchema>;
export const orderActionSchema = z.enum(ORDER_ACTIONS);

/** A cart line as sent by a client: product and quantity only, never prices. */
export const orderLineInputSchema = z.object({
  productId: idSchema,
  quantity: z
    .number({ error: 'validation.quantity.integer' })
    .int({ error: 'validation.quantity.integer' })
    .min(1, { error: 'validation.quantity.integer' })
    .max(MAX_LINE_QUANTITY, { error: 'validation.quantity.max' }),
});
export type OrderLineInput = z.infer<typeof orderLineInputSchema>;

const linesSchema = z
  .array(orderLineInputSchema)
  .min(1, { error: 'validation.order.noLines' })
  .max(300)
  .refine((lines) => new Set(lines.map((l) => l.productId)).size === lines.length, {
    error: 'validation.order.duplicateProduct',
  });

export const createOrderSchema = z.object({
  deliveryCycle: z.string().min(1).max(20),
  deliveryDate: businessDateSchema,
  routeId: idSchema,
  /** Price-list version the client displayed; a mismatch with changed prices gives PRICE_CHANGED. */
  priceListVersion: z.number().int().nonnegative(),
  lines: linesSchema,
  /** Save without submitting. */
  asDraft: z.boolean().default(false),
});
export type CreateOrderInput = z.input<typeof createOrderSchema>;

export const updateOrderSchema = z.object({
  version: z.number().int().positive(),
  priceListVersion: z.number().int().nonnegative(),
  lines: linesSchema,
  /** Required for staff edits after cutoff. */
  reason: reasonSchema.optional(),
});
export type UpdateOrderInput = z.input<typeof updateOrderSchema>;

export const cancelOrderSchema = z.object({
  reason: reasonSchema.optional(),
});

/** Quantity actually received on one line, entered when staff mark an order delivered. */
export const deliveredLineSchema = z.object({
  lineId: idSchema,
  deliveredQuantity: z.number().int().min(0),
});
export type DeliveredLineInput = z.infer<typeof deliveredLineSchema>;

export const staffTransitionSchema = z.object({
  action: z.enum(['CONFIRM', 'REJECT', 'START_PROCESSING', 'DISPATCH', 'DELIVER', 'CANCEL']),
  reason: reasonSchema.optional(),
  /** DELIVER only: received per line. Lines left out count as delivered in full. */
  deliveredLines: z.array(deliveredLineSchema).max(300).optional(),
});
export type StaffTransitionInput = z.infer<typeof staffTransitionSchema>;

export const bulkTransitionSchema = z.object({
  action: z.enum(['CONFIRM', 'START_PROCESSING', 'DISPATCH', 'DELIVER']),
  orderIds: z.array(idSchema).min(1).max(500),
});

/** Staff accepting a delivery for a distributor who cannot (D-14). */
export const acceptOnBehalfSchema = z.object({ reason: reasonSchema });

export const onBehalfOrderSchema = createOrderSchema.extend({
  distributorId: idSchema,
  reason: reasonSchema,
});

export const orderLineSchema = z.object({
  id: idSchema,
  productId: idSchema,
  sku: z.string(),
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  packLabel: z.string(),
  quantity: z.number().int(),
  unitPrice: moneySchema,
  taxRate: z.string(),
  lineTotal: moneySchema,
  deliveredQuantity: z.number().int().nullable(),
  /** What the dispatcher sent when it differs from the order (DEC-048); null when sent as ordered. */
  dispatchedQuantity: z.number().int().nullable(),
  /** Pieces per crate, to show the quantity as crates and loose pieces. */
  unitsPerCrate: z.number().int().nullable(),
});
export type OrderLine = z.infer<typeof orderLineSchema>;

export const orderHistoryEntrySchema = z.object({
  id: idSchema,
  fromStatus: orderStatusSchema.nullable(),
  toStatus: orderStatusSchema,
  revision: z.number().int(),
  actorName: z.string(),
  actorType: z.enum(['USER', 'SYSTEM']),
  reason: z.string().nullable(),
  /** Line changes on modification: productId → [old qty, new qty]. */
  diff: z.record(z.string(), z.tuple([z.number().int(), z.number().int()])).nullable(),
  /**
   * What caused the step when the status alone does not say: the distributor
   * accepting the delivery (D-14), the dispatcher changing quantities, or the
   * order being confirmed because it was paid in full (DEC-051).
   */
  event: z.enum(['ACCEPTED', 'DISPATCH_CHANGED', 'PAID_CONFIRMED']).nullable().default(null),
  createdAt: timestampSchema,
});
export type OrderHistoryEntry = z.infer<typeof orderHistoryEntrySchema>;

const refSchema = z.object({ id: idSchema, code: z.string(), name: z.string() });

export const orderSummarySchema = z.object({
  id: idSchema,
  orderNumber: z.string().nullable(),
  status: orderStatusSchema,
  deliveryDate: businessDateSchema,
  deliveryCycle: refSchema,
  route: refSchema,
  distributor: refSchema,
  lineCount: z.number().int(),
  totalQuantity: z.number().int(),
  grandTotal: moneySchema,
  /**
   * Value of what was supplied (DEC-049): the order value plus extra units sent,
   * less units not supplied, at the order price. Equal to grandTotal until the
   * dispatcher or delivery changes a quantity.
   */
  billedTotal: moneySchema,
  source: z.enum(ORDER_SOURCES),
  submittedAt: timestampSchema.nullable(),
  /** When the distributor (or staff for them) accepted the delivery; null until then (D-14). */
  acceptedAt: timestampSchema.nullable(),
  /** Whether the order has been paid for (DEC-042); null for drafts, cancelled and rejected orders. */
  payment: z
    .object({
      status: z.enum(ORDER_PAYMENT_STATUSES),
      due: moneySchema,
      paid: moneySchema,
      paidOn: businessDateSchema.nullable(),
      /** DEC-060: part of `paid` taken from the distributor's account credit. */
      fromCredit: moneySchema.default('0.00'),
      /** DEC-060: paid for this order beyond its value now; credited to the account. */
      credited: moneySchema.default('0.00'),
    })
    .nullable(),
  updatedAt: timestampSchema,
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;

// ---------------------------------------------------------------------------
// Dispatch slips (DEC-071)
// ---------------------------------------------------------------------------

export const DISPATCH_SLIP_STATUSES = ['ISSUED', 'CANCELLED'] as const;
export const dispatchSlipStatusSchema = z.enum(DISPATCH_SLIP_STATUSES);

/**
 * What one vehicle carries of one distributor's order: printed as the dispatch
 * slip (the GRN book's page) and shown to the distributor. An order can go out
 * on several vehicles, each with its own slip; numbered DS/26-27/0001 by
 * financial year. No prices.
 */
export const dispatchSlipSchema = z.object({
  id: idSchema,
  slipNumber: z.string(),
  orderId: idSchema,
  orderNumber: z.string().nullable(),
  deliveryDate: businessDateSchema,
  distributor: refSchema,
  route: refSchema.nullable(),
  transporterName: z.string(),
  vehicleNo: z.string(),
  status: dispatchSlipStatusSchema,
  /** When it was issued and by whom (the dispatcher's sign). */
  issuedAt: timestampSchema,
  issuedBy: z.string(),
  cancelReason: z.string().nullable(),
  cancelledAt: timestampSchema.nullable(),
  cancelledBy: z.string().nullable(),
  /** The driver's signature (SVG path data in a 600 x 200 box), taken on the dispatcher's phone. */
  driverSignature: z.string().nullable().default(null),
  driverSignedAt: timestampSchema.nullable().default(null),
  /** DEC-073: the dispatcher's own signature, above "Dispatcher", and who signed. */
  dispatcherSignature: z.string().nullable().default(null),
  dispatcherSignedAt: timestampSchema.nullable().default(null),
  dispatcherSignedBy: z.string().nullable().default(null),
  lines: z.array(
    z.object({
      lineId: idSchema,
      productId: idSchema,
      sku: z.string(),
      nameEn: z.string(),
      nameHi: z.string().nullable(),
      packLabel: z.string(),
      /** The product's category (English) and place in the catalogue, for the book's layout. */
      categoryName: z.string(),
      sortOrder: z.number().int(),
      unitsPerCrate: z.number().int().nullable(),
      /** Pieces on this vehicle. */
      quantity: z.number().int(),
    }),
  ),
});
export type DispatchSlip = z.infer<typeof dispatchSlipSchema>;

export const dispatchSlipInputSchema = z.object({
  transporterName: z.string().trim().min(1, { error: 'validation.required' }).max(120),
  vehicleNo: vehicleNoSchema,
  /** Pieces of each order line on this vehicle; lines left out or at 0 are not on it. */
  lines: z
    .array(
      z.object({
        lineId: idSchema,
        quantity: z
          .number({ error: 'validation.quantity.integer' })
          .int({ error: 'validation.quantity.integer' })
          .min(0, { error: 'validation.quantity.integer' })
          .max(MAX_LINE_QUANTITY, { error: 'validation.quantity.max' }),
      }),
    )
    .min(1)
    .max(300),
});
export type DispatchSlipInput = z.input<typeof dispatchSlipInputSchema>;

export const cancelDispatchSlipSchema = z.object({ reason: reasonSchema });

export const SLIP_SIGNERS = ['DRIVER', 'DISPATCHER'] as const;
export type SlipSigner = (typeof SLIP_SIGNERS)[number];

export const signDispatchSlipSchema = z.object({
  signature: signatureSchema,
  /** Who signs: the driver (DEC-072) or the dispatcher (DEC-073). */
  signer: z.enum(SLIP_SIGNERS).default('DRIVER'),
});
export type SignDispatchSlipInput = z.input<typeof signDispatchSlipSchema>;
export type CancelDispatchSlipInput = z.input<typeof cancelDispatchSlipSchema>;

export const orderDetailSchema = orderSummarySchema.extend({
  lines: z.array(orderLineSchema),
  subtotal: moneySchema,
  taxTotal: moneySchema,
  priceListVersion: z.number().int(),
  revision: z.number().int(),
  version: z.number().int(),
  editableUntil: timestampSchema,
  cancelReason: z.string().nullable(),
  rejectReason: z.string().nullable(),
  overrideReason: z.string().nullable(),
  allowedActions: z.array(orderActionSchema),
  /** Value of units ordered but not delivered; null until delivery is recorded (Q-29). */
  shortSupplyCredit: moneySchema.nullable(),
  /** Value of units sent beyond the order (DEC-048); null when nothing extra was sent. */
  extraSupplyCharge: moneySchema.nullable(),
  /** Who accepted the delivery and how (D-14). */
  acceptance: z
    .object({
      acceptedAt: timestampSchema,
      acceptedBy: z.string(),
      /** Accepted by staff on the distributor's behalf, with a reason. */
      byStaff: z.boolean(),
      reason: z.string().nullable(),
    })
    .nullable(),
  history: z.array(orderHistoryEntrySchema),
  /**
   * DEC-071: the vehicles the delivery comes on, one dispatch slip each. The
   * distributor sees issued slips; staff also see cancelled ones.
   */
  dispatchSlips: z.array(dispatchSlipSchema).default([]),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;

const csv = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(item));

export const orderListQuerySchema = pageQuerySchema.extend({
  status: csv(orderStatusSchema).optional(),
  deliveryCycle: z.string().max(20).optional(),
  deliveryDateFrom: businessDateSchema.optional(),
  deliveryDateTo: businessDateSchema.optional(),
  routeId: idSchema.optional(),
  distributorId: idSchema.optional(),
  productId: idSchema.optional(),
});
export type OrderListQuery = z.input<typeof orderListQuerySchema>;

/** Ordering slots offered to a distributor: cycles, open dates, routes and occupancy. */
export const orderSlotsSchema = z.object({
  now: timestampSchema,
  /** Delivered orders the distributor has not accepted yet; new orders wait for these (D-14). */
  awaitingAcceptance: z.array(
    z.object({
      orderId: idSchema,
      orderNumber: z.string().nullable(),
      deliveryDate: businessDateSchema,
      cycleCode: z.string(),
      /** DEC-071: the vehicles it came on (dispatch slips in force). */
      vehicles: z.array(z.object({ slipNumber: z.string(), vehicleNo: z.string() })).default([]),
    }),
  ),
  routes: z.array(refSchema.extend({ isPrimary: z.boolean() })),
  /** The window now, for the countdown (DEC-057); null when no delivery is due soon. */
  window: orderWindowSchema.nullable().optional(),
  cycles: z.array(
    z.object({
      code: z.string(),
      nameEn: z.string(),
      nameHi: z.string().nullable(),
      dates: z.array(
        z.object({
          deliveryDate: businessDateSchema,
          cutoffAt: timestampSchema,
          /** Existing active order per route for this date and cycle. */
          existingOrders: z.array(
            z.object({ routeId: idSchema, orderId: idSchema, status: orderStatusSchema }),
          ),
        }),
      ),
    }),
  ),
});
export type OrderSlots = z.infer<typeof orderSlotsSchema>;

/** Body of a 409 PRICE_CHANGED error: the lines whose prices changed. */
export const priceChangedDetailsSchema = z.object({
  priceListVersion: z.number().int(),
  changes: z.array(z.object({ productId: idSchema, oldPrice: moneySchema, newPrice: moneySchema })),
});
export type PriceChangedDetails = z.infer<typeof priceChangedDetailsSchema>;

export const demandSheetSchema = z.object({
  deliveryDate: businessDateSchema,
  deliveryCycle: z.string(),
  /**
   * Every product on the sheet, in catalogue order, with what the dispatch
   * sheet needs to turn pieces into crates and litres (DEC-046). Crate values
   * are the base distributor and retail prices on the delivery date.
   */
  products: z.array(
    z.object({
      productId: idSchema,
      sku: z.string(),
      name: z.string(),
      categoryId: idSchema,
      unitsPerCrate: z.number().int().nullable(),
      litresPerCrate: z.number().nullable(),
      /** Litres (or kg) in one piece, from the pack size; null for pieces. */
      packLitres: z.number().nullable(),
      crateValue: moneySchema.nullable(),
      retailCrateValue: moneySchema.nullable(),
    }),
  ),
  /** Demand per distributor: one row each, for loading and dispatch. */
  distributors: z.array(
    z.object({
      distributor: refSchema,
      route: refSchema,
      orderNumber: z.string().nullable(),
      /** Empty crates the distributor returned at the depot: against this order or on the delivery date. */
      cratesIn: z.number().int(),
      /** Crates the dispatcher recorded as loaded for this order; null until recorded. */
      cratesOut: z.number().int().nullable(),
      /**
       * `quantity` is what goes out: the dispatcher's quantity once set, else the
       * order's. `orderedQuantity` is what the distributor ordered.
       */
      lines: z.array(
        z.object({
          productId: idSchema,
          quantity: z.number().int(),
          orderedQuantity: z.number().int(),
        }),
      ),
    }),
  ),
  routes: z.array(
    z.object({
      route: refSchema,
      orderCount: z.number().int(),
      lines: z.array(
        z.object({
          productId: idSchema,
          sku: z.string(),
          name: z.string(),
          quantity: z.number().int(),
        }),
      ),
    }),
  ),
});
export type DemandSheet = z.infer<typeof demandSheetSchema>;

/** Submitting a saved draft re-checks prices against the version the client shows. */
export const submitDraftSchema = z.object({
  priceListVersion: z.number().int().nonnegative(),
});

/** Lines of an earlier order for "Repeat order" (FR-CAT-10): only products orderable now. */
export const repeatCartSchema = z.object({
  lines: z.array(orderLineInputSchema),
  /** Products left out because they are inactive or unavailable now. */
  skippedProductIds: z.array(idSchema),
});
export type RepeatCart = z.infer<typeof repeatCartSchema>;

// ---------------------------------------------------------------------------
// Dispatch (DEC-048): the dispatcher loads each order route by route and may
// send more or less than was ordered. The account follows what is sent.
// ---------------------------------------------------------------------------

/** Orders a dispatcher may change; earlier ones wait for confirmation. */
export const DISPATCHABLE_STATUSES = ['CONFIRMED', 'PROCESSING', 'DISPATCHED'] as const;

export const dispatchQuerySchema = z.object({
  date: businessDateSchema,
  cycle: z.string().min(1).max(20),
  routeId: idSchema.optional(),
});
export type DispatchQuery = z.input<typeof dispatchQuerySchema>;

export const dispatchOrderSchema = z.object({
  orderId: idSchema,
  orderNumber: z.string().nullable(),
  status: orderStatusSchema,
  version: z.number().int(),
  distributor: refSchema,
  route: refSchema.nullable(),
  lines: z.array(
    z.object({
      lineId: idSchema,
      productId: idSchema,
      sku: z.string(),
      nameEn: z.string(),
      nameHi: z.string().nullable(),
      packLabel: z.string(),
      unitsPerCrate: z.number().int().nullable(),
      /** The crate the product travels in; null when it goes loose. */
      crateTypeId: idSchema.nullable(),
      quantity: z.number().int(),
      dispatchedQuantity: z.number().int().nullable(),
      unitPrice: moneySchema,
    }),
  ),
  extraSupplyCharge: moneySchema,
  shortSupplyCredit: moneySchema,
  /** The reason given for the last change, if any. */
  changeReason: z.string().nullable(),
  /** Crates given with this order and empties taken back against it (FR-CRT-11/12). */
  crates: z.object({
    given: z.array(z.object({ crateTypeId: idSchema, quantity: z.number().int() })),
    /** Number of the record the crates were given under; null until given. */
    givenNumber: z.string().nullable(),
    takenBack: z.array(z.object({ crateTypeId: idSchema, quantity: z.number().int() })),
    /** Crates the distributor holds now, all types. */
    balance: z.number().int(),
  }),
  /** DEC-071: the vehicles the order goes out on, one dispatch slip each (cancelled ones too). */
  slips: z.array(dispatchSlipSchema),
});
export type DispatchOrder = z.infer<typeof dispatchOrderSchema>;

export const dispatchBoardSchema = z.object({
  deliveryDate: businessDateSchema,
  deliveryCycle: z.string(),
  /** Routes the dispatcher may work on, for the filter. */
  routes: z.array(refSchema),
  orders: z.array(dispatchOrderSchema),
  /** Placed orders not yet confirmed: shown, but not loaded yet. */
  waiting: z.array(
    z.object({
      orderId: idSchema,
      orderNumber: z.string().nullable(),
      distributor: refSchema,
      route: refSchema.nullable(),
    }),
  ),
});
export type DispatchBoard = z.infer<typeof dispatchBoardSchema>;

export const dispatchInputSchema = z.object({
  version: z.number().int().positive(),
  /** Every line's quantity to send, in pieces; 0 sends none. */
  lines: z
    .array(
      z.object({
        lineId: idSchema,
        dispatchedQuantity: z
          .number({ error: 'validation.quantity.integer' })
          .int({ error: 'validation.quantity.integer' })
          .min(0, { error: 'validation.quantity.integer' })
          .max(MAX_LINE_QUANTITY, { error: 'validation.quantity.max' }),
      }),
    )
    .min(1)
    .max(300),
  /** Required when any line differs from the order. */
  reason: reasonSchema.optional(),
  /** Also mark the order dispatched (from Confirmed it passes through Processing). */
  markDispatched: z.boolean().default(false),
});
export type DispatchInput = z.input<typeof dispatchInputSchema>;
