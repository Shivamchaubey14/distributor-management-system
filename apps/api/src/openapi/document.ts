/**
 * The OpenAPI document, generated from the Zod schemas in packages/contracts
 * (ADR-12), never written by hand. Each module registers its paths here as it
 * is built; milestone 3.0 has the shared envelopes and the health checks.
 */
import './zod-setup';
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  grnInputSchema,
  grnCancelSchema,
  signGrnSchema,
  stockAdjustInputSchema,
  adminDashboardSchema,
  masterImportPreviewSchema,
  masterImportCommitSchema,
  masterImportResultSchema,
  exportRequestSchema,
  exportJobSchema,
  notificationSchema,
  announcementSchema,
  announcementInputSchema,
  retailerCrateTxnSchema,
  crateTxnSchema,
  dairyCrateTxnSchema,
  crateAdjustmentSchema,
  crateVerifySchema,
  crateDailySchema,
  createPaymentIntentSchema,
  paymentIntentSchema,
  orderPaymentOptionsSchema,
  useCreditSchema,
  distributorDashboardSchema,
  accountStatementSchema,
  accountsOverviewSchema,
  accountSummarySchema,
  paymentInputSchema,
  stockRegisterSchema,
  grnSchema,
  crateBalanceSchema,
  reportResultSchema,
  assistantMessageInputSchema,
  assistantReplySchema,
  assistantStreamEventSchema,
  acceptOnBehalfSchema,
  bulkTransitionSchema,
  cancelOrderSchema,
  createOrderSchema,
  demandSheetSchema,
  dispatchBoardSchema,
  dispatchInputSchema,
  dispatchOrderSchema,
  dispatchSlipInputSchema,
  dispatchSlipSchema,
  cancelDispatchSlipSchema,
  signDispatchSlipSchema,
  onBehalfOrderSchema,
  orderDetailSchema,
  orderSlotsSchema,
  orderSummarySchema,
  orderWindowBoardSchema,
  repeatCartSchema,
  staffTransitionSchema,
  submitDraftSchema,
  updateOrderSchema,
  windowExtensionInputSchema,
  windowExtensionSchema,
  appSettingsSchema,
  approveDistributorSchema,
  bankAccountSchema,
  bankRevealSchema,
  distributorCreateSchema,
  distributorDocumentSchema,
  distributorSchema,
  distributorStatsSchema,
  distributorStatusChangeSchema,
  distributorUpdateSchema,
  myProfileSchema,
  registrationSchema,
  registrationStatusSchema,
  registrationSubmitResponseSchema,
  rejectDistributorSchema,
  retailerAdminCreateSchema,
  retailerReassignmentSchema,
  retailerReassignSchema,
  retailerSchema,
  retailerStatsSchema,
  retailerLocationSchema,
  retailerStatusChangeSchema,
  retailerUpdateSchema,
  verifySchema,
  catalogueResponseSchema,
  categoryInputSchema,
  categorySchema,
  crateTypeInputSchema,
  crateTypeSchema,
  deliveryCycleInputSchema,
  deliveryCycleSchema,
  distributorOptionSchema,
  documentTypeInputSchema,
  documentTypeSchema,
  nonDeliveryDateInputSchema,
  nonDeliveryDateSchema,
  priceImportCommitSchema,
  priceImportPreviewSchema,
  priceImportResultSchema,
  priceInputSchema,
  priceSchema,
  productImageSchema,
  productInputSchema,
  productSchema,
  productStatusSchema,
  routeInputSchema,
  routeSchema,
  statusChangeSchema,
  uomInputSchema,
  uomSchema,
  auditLogSchema,
  changePasswordSchema,
  roleInputSchema,
  roleSchema,
  staffUserInputSchema,
  staffUserSchema,
  staffUserStatusChangeSchema,
  userPagesInputSchema,
  errorEnvelopeSchema,
  forgotPasswordSchema,
  otpRequestResponseSchema,
  otpRequestSchema,
  otpVerifyResponseSchema,
  otpVerifySchema,
  pageMetaSchema,
  preferencesSchema,
  principalSchema,
  publicConfigSchema,
  pushTokenSchema,
  refreshRequestSchema,
  resetPasswordSchema,
  sessionDeviceSchema,
  staffLoginResponseSchema,
  staffLoginSchema,
  staffSecondFactorSchema,
  tokensSchema,
  monitoringOverviewSchema,
  monitoringEventSchema,
  errorIssueSchema,
  clientErrorSchema,
} from '@dms/contracts';

export function buildOpenApi(version: string) {
  const registry = new OpenAPIRegistry();
  const ErrorEnvelope = registry.register('ErrorEnvelope', errorEnvelopeSchema);
  registry.register('PageMeta', pageMetaSchema);
  registry.registerComponent('securitySchemes', 'bearer', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  const errors = {
    500: {
      description: 'Unexpected error',
      content: { 'application/json': { schema: ErrorEnvelope } },
    },
  };

  registry.registerPath({
    method: 'get',
    path: '/health/live',
    tags: ['Health'],
    summary: 'The process is running',
    responses: {
      200: {
        description: 'Alive',
        content: {
          'application/json': {
            schema: z.object({
              status: z.literal('ok'),
              version: z.string(),
              uptimeSeconds: z.number().int(),
            }),
          },
        },
      },
      ...errors,
    },
  });
  const check = z.enum(['up', 'down', 'skipped']);
  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    tags: ['Health'],
    summary: 'The API can serve: database and Redis answer',
    responses: {
      200: {
        description: 'Ready',
        content: {
          'application/json': {
            schema: z.object({
              status: z.enum(['ok', 'unavailable']),
              checks: z.object({ database: check, redis: check }),
            }),
          },
        },
      },
      503: { description: 'A dependency is down' },
    },
  });

  // Sign-in and sessions (milestone 3.2).
  const data = (schema: z.ZodType) => ({
    description: 'OK',
    content: { 'application/json': { schema: z.object({ data: schema }) } },
  });
  const problem = (description: string) => ({
    description,
    content: { 'application/json': { schema: ErrorEnvelope } },
  });
  const json = (schema: z.ZodType) => ({
    body: { content: { 'application/json': { schema } } },
  });
  const auth = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    summary: string,
    opts: { body?: z.ZodType; result?: z.ZodType; secure?: boolean } = {},
  ) =>
    registry.registerPath({
      method,
      path,
      tags: [path.startsWith('/config') ? 'Config' : 'Auth'],
      summary,
      ...(opts.secure ? { security: [{ bearer: [] }] } : {}),
      ...(opts.body ? { request: json(opts.body) } : {}),
      responses: {
        200: opts.result ? data(opts.result) : { description: 'OK' },
        400: problem('VALIDATION_FAILED'),
        401: problem(
          'UNAUTHENTICATED, INVALID_CREDENTIALS, TOKEN_EXPIRED, OTP_INVALID, OTP_EXPIRED',
        ),
        403: problem('ACCOUNT_INACTIVE, FORBIDDEN'),
        429: problem('RATE_LIMITED, OTP_SEND_LIMIT, OTP_ATTEMPTS_EXCEEDED (with Retry-After)'),
        ...errors,
      },
    });
  auth('get', '/config/public', 'App configuration before sign-in', { result: publicConfigSchema });
  auth('post', '/auth/otp/request', 'Send a sign-in code (the same answer for every number)', {
    body: otpRequestSchema,
    result: otpRequestResponseSchema,
  });
  auth(
    'post',
    '/auth/otp/verify',
    'Check the code: a session, or a registration token for a new number',
    {
      body: otpVerifySchema,
      result: otpVerifyResponseSchema,
    },
  );
  auth('post', '/auth/login', 'Staff sign-in; may ask for a second factor', {
    body: staffLoginSchema,
    result: staffLoginResponseSchema,
  });
  auth('post', '/auth/login/2fa', 'Staff second factor', {
    body: staffSecondFactorSchema,
    result: staffLoginResponseSchema,
  });
  auth(
    'post',
    '/auth/refresh',
    'Rotate the refresh token (web: cookie plus X-Requested-With; phone: body)',
    {
      body: refreshRequestSchema,
      result: tokensSchema,
    },
  );
  auth('post', '/auth/logout', 'End this session', { body: refreshRequestSchema });
  auth('post', '/auth/password/forgot', 'Send a password reset code to the staff mobile', {
    body: forgotPasswordSchema,
  });
  auth('post', '/auth/password/reset', 'Set a new password with the code; ends all sessions', {
    body: resetPasswordSchema,
  });
  auth('get', '/auth/me', 'The signed-in user, roles and permissions', {
    result: principalSchema,
    secure: true,
  });
  auth('patch', '/auth/me/preferences', 'Language and reminders', {
    body: preferencesSchema,
    secure: true,
  });
  auth('post', '/auth/password/change', 'Change the password; other sessions end', {
    body: changePasswordSchema,
    secure: true,
  });
  auth('get', '/auth/devices', 'Signed-in devices', {
    result: z.array(sessionDeviceSchema),
    secure: true,
  });
  auth('delete', '/auth/devices/{id}', 'Sign a device out', { secure: true });
  auth('post', '/auth/devices/push-token', "Register this device's push token", {
    body: pushTokenSchema,
    secure: true,
  });

  // Administration (milestone 3.3): every endpoint needs the permission named in its summary.
  const PageMeta = pageMetaSchema;
  const admin = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    summary: string,
    opts: { body?: z.ZodType; result?: z.ZodType; list?: z.ZodType; tag?: string } = {},
  ) =>
    registry.registerPath({
      method,
      path,
      tags: [opts.tag ?? 'Administration'],
      summary,
      security: [{ bearer: [] }],
      ...(opts.body ? { request: json(opts.body) } : {}),
      responses: {
        200: opts.list
          ? {
              description: 'A page',
              content: {
                'application/json': {
                  schema: z.object({ data: z.array(opts.list), meta: PageMeta }),
                },
              },
            }
          : opts.result
            ? data(opts.result)
            : { description: 'OK' },
        400: problem('VALIDATION_FAILED'),
        401: problem('UNAUTHENTICATED'),
        403: problem('FORBIDDEN'),
        404: problem('NOT_FOUND'),
        409: problem('DUPLICATE, INVALID_STATUS_TRANSITION'),
        ...errors,
      },
    });
  admin('get', '/users', 'Staff users (users.view)', { list: staffUserSchema });
  admin('post', '/users', 'Add a staff user (users.manage)', {
    body: staffUserInputSchema,
    result: staffUserSchema,
  });
  admin('patch', '/users/{id}', 'Change a staff user (users.manage)', {
    body: staffUserInputSchema,
    result: staffUserSchema,
  });
  admin('patch', '/users/{id}/status', 'Activate or deactivate (users.manage)', {
    body: staffUserStatusChangeSchema,
    result: staffUserSchema,
  });
  admin('post', '/users/{id}/reset-password', 'Reset the password; sessions end (users.manage)');
  admin('put', '/users/{id}/pages', 'Choose sidebar pages, DEC-063 (users.manage)', {
    body: userPagesInputSchema,
    result: staffUserSchema,
  });
  admin('delete', '/users/{id}/sessions', 'Sign the user out everywhere (users.manage)');
  admin('get', '/roles', 'Roles with permissions (users.view)', { result: z.array(roleSchema) });
  admin('post', '/roles', 'Add a role (roles.manage)', {
    body: roleInputSchema,
    result: roleSchema,
  });
  admin('patch', '/roles/{id}', 'Change a custom role (roles.manage)', {
    body: roleInputSchema,
    result: roleSchema,
  });
  admin('delete', '/roles/{id}', 'Delete an unused custom role (roles.manage)');
  admin('get', '/permissions', 'The permission catalogue (roles.manage)', {
    result: z.array(z.object({ code: z.string(), module: z.string() })),
  });
  admin('get', '/settings', 'App settings (settings.manage)', { result: appSettingsSchema });
  admin('put', '/settings', 'Save app settings (settings.manage)', {
    body: appSettingsSchema,
    result: appSettingsSchema,
  });
  admin('get', '/audit-logs', 'The audit log, newest first (audit.view)', { list: auditLogSchema });

  // Masters, products, prices and the catalogue (milestone 3.4).
  const masters: [string, string, z.ZodType, z.ZodType][] = [
    ['/masters/routes', 'Routes', routeSchema, routeInputSchema],
    ['/masters/delivery-cycles', 'Delivery cycles', deliveryCycleSchema, deliveryCycleInputSchema],
    ['/masters/uom', 'Units of measure', uomSchema, uomInputSchema],
    ['/masters/crate-types', 'Crate types', crateTypeSchema, crateTypeInputSchema],
    ['/masters/document-types', 'Document types', documentTypeSchema, documentTypeInputSchema],
    ['/categories', 'Product categories', categorySchema, categoryInputSchema],
  ];
  for (const [path, name, schema, input] of masters) {
    const perm =
      path === '/categories'
        ? 'products.view / categories.manage'
        : 'masters.view / masters.manage';
    admin('get', path, `${name}: every row (${perm})`, { result: z.array(schema) });
    admin('post', path, `Add (${perm})`, { body: input, result: schema });
    admin('patch', `${path}/{id}`, `Change (${perm})`, { body: input, result: schema });
    admin('patch', `${path}/{id}/status`, `Switch on or off (${perm})`, {
      body: statusChangeSchema,
      result: schema,
    });
  }
  admin('get', '/masters/non-delivery-dates', 'Holidays (masters.view)', {
    result: z.array(nonDeliveryDateSchema),
  });
  admin('post', '/masters/non-delivery-dates', 'Add a holiday (masters.manage)', {
    body: nonDeliveryDateInputSchema,
    result: nonDeliveryDateSchema,
  });
  admin('delete', '/masters/non-delivery-dates/{id}', 'Remove a holiday (masters.manage)');
  admin('get', '/products', 'Products (products.view)', { list: productSchema });
  admin('get', '/products/{id}', 'A product (products.view)', { result: productSchema });
  admin('post', '/products', 'Add a product (products.manage)', {
    body: productInputSchema,
    result: productSchema,
  });
  admin(
    'patch',
    '/products/{id}',
    'Change a product; send version (products.manage; 409 VERSION_CONFLICT)',
    { body: productInputSchema, result: productSchema },
  );
  admin('patch', '/products/{id}/status', 'Active / available with a reason (products.manage)', {
    body: productStatusSchema,
    result: productSchema,
  });
  admin(
    'post',
    '/products/{id}/images',
    'Add a photo: JPEG, PNG or WebP up to 2 MB, multipart "file"; stored as WebP at 128, 384 and 768 px; at most 5 (products.manage)',
    { result: productImageSchema },
  );
  admin('patch', '/products/{id}/images/{imageId}', 'Make it the main photo (products.manage)', {
    body: z.object({ isPrimary: z.literal(true) }),
    result: productImageSchema,
  });
  admin(
    'delete',
    '/products/{id}/images/{imageId}',
    'Remove a photo; the next becomes the main one (products.manage)',
  );
  admin('get', '/distributors/lookup', 'Active distributors for pickers (distributors.view)', {
    result: z.array(distributorOptionSchema),
  });
  admin('get', '/prices', 'Price history, or the list in force at ?at= (prices.view)', {
    list: priceSchema,
  });
  admin('post', '/prices', 'Start a new price (prices.manage; never back-dated)', {
    body: priceInputSchema,
    result: priceSchema,
  });
  admin(
    'post',
    '/prices/import/preview',
    'Check a price sheet (.xlsx, multipart: file, effectiveFrom) (prices.manage)',
    { result: priceImportPreviewSchema },
  );
  admin(
    'post',
    '/prices/import/commit',
    'Apply a checked sheet; Idempotency-Key recommended (prices.manage)',
    { body: priceImportCommitSchema, result: priceImportResultSchema },
  );
  admin(
    'get',
    '/catalogue',
    "The distributor's catalogue at its own prices (distributors only; ?routeId=)",
    { result: catalogueResponseSchema.shape.data },
  );

  // Distributors, registration and retailers (milestone 3.5).
  admin('get', '/distributors/stats', 'Counts by status (distributors.view)', {
    result: distributorStatsSchema,
  });
  admin(
    'get',
    '/distributors',
    'Distributors; route-scoped staff see their routes plus the approval queue (distributors.view)',
    { list: distributorSchema },
  );
  admin('get', '/distributors/{id}', 'A distributor (distributors.view; 404 outside your routes)', {
    result: distributorSchema,
  });
  admin(
    'post',
    '/distributors',
    'Add an active distributor and its sign-in; Idempotency-Key recommended (distributors.create)',
    { body: distributorCreateSchema, result: distributorSchema },
  );
  admin('patch', '/distributors/{id}', 'Change; send version (distributors.update)', {
    body: distributorUpdateSchema,
    result: distributorSchema,
  });
  admin('post', '/distributors/{id}/approve', 'Approve: code and route (distributors.approve)', {
    body: approveDistributorSchema,
    result: distributorSchema,
  });
  admin('post', '/distributors/{id}/reject', 'Reject with a reason (distributors.approve)', {
    body: rejectDistributorSchema,
    result: distributorSchema,
  });
  admin(
    'patch',
    '/distributors/{id}/status',
    'Deactivate / suspend with a reason (sessions end), or reactivate (distributors.status)',
    { body: distributorStatusChangeSchema, result: distributorSchema },
  );
  admin(
    'put',
    '/distributors/{id}/routes',
    'Routes and primary route (distributors.routes.assign)',
    { body: approveDistributorSchema, result: distributorSchema },
  );
  admin('get', '/distributors/{id}/documents', 'Documents (distributors.view)', {
    result: z.array(distributorDocumentSchema),
  });
  admin(
    'post',
    '/distributors/{id}/documents/{docId}/verify',
    'Verify or reject with remarks (distributors.documents.verify)',
    { body: verifySchema, result: distributorDocumentSchema },
  );
  admin('get', '/distributors/{id}/bank-accounts', 'Bank details, masked (distributors.view)', {
    result: z.array(bankAccountSchema),
  });
  admin(
    'post',
    '/distributors/{id}/bank-accounts/{accountId}/verify',
    'Verify bank details (distributors.bank.verify)',
    { body: verifySchema, result: bankAccountSchema },
  );
  admin(
    'post',
    '/distributors/{id}/bank-accounts/{accountId}/reveal',
    'The full account number, audited (distributors.bank.reveal)',
    { result: bankRevealSchema },
  );
  auth(
    'post',
    '/registrations',
    'Apply with the registration token from /auth/otp/verify; starts the applicant session',
    { body: registrationSchema, result: registrationSubmitResponseSchema },
  );
  auth('get', '/registrations/me', 'The application', {
    result: registrationStatusSchema,
    secure: true,
  });
  auth(
    'post',
    '/registrations/me/documents',
    'Upload a document: PDF, JPEG or PNG up to 5 MB (multipart: file, documentTypeId, documentNumber?, expiryDate?)',
    { result: distributorDocumentSchema, secure: true },
  );
  admin('get', '/me/profile', "The distributor's own profile (profile.view)", {
    result: myProfileSchema,
  });
  admin('get', '/retailers/stats', 'Counts (retailers.view)', { result: retailerStatsSchema });
  admin('get', '/retailers', "Retailers: a distributor's own, staff's routes (retailers.view)", {
    list: retailerSchema,
  });
  admin('get', '/retailers/{id}', 'A retailer (retailers.view)', { result: retailerSchema });
  admin('get', '/retailers/{id}/history', 'Moves between distributors (retailers.view)', {
    result: z.array(retailerReassignmentSchema),
  });
  admin(
    'post',
    '/retailers',
    'Add; distributors add to their own list; clientRef de-duplicates offline records (retailers.create)',
    { body: retailerAdminCreateSchema, result: retailerSchema },
  );
  admin('patch', '/retailers/{id}', 'Change; send version (retailers.update)', {
    body: retailerUpdateSchema,
    result: retailerSchema,
  });
  admin(
    'patch',
    '/retailers/{id}/status',
    'Activate or deactivate with a reason (retailers.status)',
    { body: retailerStatusChangeSchema, result: retailerSchema },
  );
  admin(
    'put',
    '/retailers/{id}/location',
    "The shop's GPS location from the phone (retailers.update, FR-RET-06)",
    {
      body: retailerLocationSchema,
      result: retailerSchema,
    },
  );
  admin(
    'post',
    '/retailers/{id}/reassign',
    'Move to another distributor with a reason (retailers.reassign)',
    { body: retailerReassignSchema, result: retailerSchema },
  );

  // Orders, dispatch and ordering windows (milestone 3.6a).
  const orders = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    summary: string,
    opts: { body?: z.ZodType; result?: z.ZodType; list?: z.ZodType } = {},
  ) => admin(method, path, summary, { ...opts, tag: 'Orders' });
  orders(
    'get',
    '/orders',
    "Orders: a distributor's own; staff see their routes, never drafts (orders.view)",
    {
      list: orderSummarySchema,
    },
  );
  orders(
    'get',
    '/orders/slots',
    'Delivery dates open now, the live window, deliveries to accept (distributor; orders.create)',
    {
      result: orderSlotsSchema,
    },
  );
  orders(
    'post',
    '/orders',
    'Place or save a draft; Idempotency-Key honoured; 409 ORDER_SLOT_TAKEN / PRICE_CHANGED / DELIVERY_NOT_ACCEPTED, 422 CUTOFF_PASSED / QUANTITY_RULE_VIOLATION (distributor; orders.create)',
    { body: createOrderSchema, result: orderDetailSchema },
  );
  orders('get', '/orders/{id}', 'An order with lines, history and allowed actions (orders.view)', {
    result: orderDetailSchema,
  });
  orders(
    'put',
    '/orders/{id}',
    'Change the lines: a distributor before the cutoff; staff with a reason after it (orders.update / orders.override)',
    { body: updateOrderSchema, result: orderDetailSchema },
  );
  orders('post', '/orders/{id}/submit', 'Submit a draft (distributor; orders.create)', {
    body: submitDraftSchema,
    result: orderDetailSchema,
  });
  orders('post', '/orders/{id}/cancel', 'Cancel before the cutoff (distributor; orders.cancel)', {
    body: cancelOrderSchema,
    result: orderDetailSchema,
  });
  orders('delete', '/orders/{id}', 'Delete a draft (distributor; orders.update)');
  orders(
    'get',
    '/orders/{id}/repeat-cart',
    'The lines of an order still orderable (distributor; orders.create)',
    {
      result: repeatCartSchema,
    },
  );
  orders(
    'post',
    '/orders/{id}/accept',
    'Accept the delivery (D-14, DEC-049) (distributor; orders.view)',
    {
      result: orderDetailSchema,
    },
  );
  orders(
    'post',
    '/orders/{id}/transitions',
    'Confirm, reject, process, dispatch, deliver or cancel (orders.confirm / reject / fulfil)',
    { body: staffTransitionSchema, result: orderDetailSchema },
  );
  orders(
    'post',
    '/orders/transitions/bulk',
    'The same action on many orders: { updated, skipped }',
    {
      body: bulkTransitionSchema,
    },
  );
  orders(
    'post',
    '/orders/on-behalf',
    'Place an order for a distributor with a reason (staff; orders.override)',
    {
      body: onBehalfOrderSchema,
      result: orderDetailSchema,
    },
  );
  orders(
    'post',
    '/orders/{id}/accept-on-behalf',
    'Accept a delivery for the distributor (staff; orders.override)',
    {
      body: acceptOnBehalfSchema,
      result: orderDetailSchema,
    },
  );
  orders(
    'put',
    '/orders/{id}/delivered-quantities',
    'Correct received quantities with a reason (staff; orders.fulfil)',
    {
      result: orderDetailSchema,
    },
  );
  orders(
    'get',
    '/orders/{id}/catalogue',
    "The distributor's catalogue, for a staff edit (staff; orders.override)",
  );
  orders(
    'get',
    '/orders/demand-sheet',
    'What goes out for a delivery, by product, distributor and route (staff; orders.view)',
    {
      result: demandSheetSchema,
    },
  );
  orders('get', '/dispatch', 'Orders to load for a date and cycle (orders.dispatch)', {
    result: dispatchBoardSchema,
  });
  orders(
    'put',
    '/orders/{id}/dispatch',
    'Set dispatched quantities (a reason when they differ) and mark dispatched (orders.dispatch)',
    {
      body: dispatchInputSchema,
      result: dispatchOrderSchema,
    },
  );
  orders(
    'post',
    '/orders/{id}/dispatch-slips',
    'DEC-071: load part or all of what is sent onto a vehicle; issues a dispatch slip DS/yy-yy/nnnn (orders.dispatch)',
    { body: dispatchSlipInputSchema, result: dispatchSlipSchema },
  );
  orders(
    'post',
    '/orders/{id}/dispatch-slips/{slipId}/cancel',
    'DEC-071: cancel a dispatch slip with a reason; its pieces can be loaded again (orders.dispatch)',
    { body: cancelDispatchSlipSchema, result: dispatchSlipSchema },
  );
  orders(
    'put',
    '/orders/{id}/dispatch-slips/{slipId}/signature',
    "DEC-072: the driver's signature on a dispatch slip, taken on the dispatcher's phone (orders.dispatch)",
    { body: signDispatchSlipSchema, result: dispatchSlipSchema },
  );
  orders('get', '/order-windows', 'The ordering window board (orders.view)', {
    result: orderWindowBoardSchema,
  });
  orders('post', '/order-windows', 'Keep ordering open for one distributor (orders.override)', {
    body: windowExtensionInputSchema,
    result: windowExtensionSchema,
  });
  orders('post', '/order-windows/{id}/revoke', 'Close a kept-open window (orders.override)', {
    result: windowExtensionSchema,
  });

  // Accounts, stock, crates, reports and the assistant.
  const area =
    (tag: string) =>
    (
      method: 'get' | 'post' | 'put',
      path: string,
      summary: string,
      opts: { body?: z.ZodType; result?: z.ZodType; list?: z.ZodType } = {},
    ) =>
      admin(method, path, summary, { ...opts, tag });
  const accounts = area('Accounts');
  accounts('get', '/accounts/me', "A distributor's own statement (accounts.view)", {
    result: accountStatementSchema,
  });
  accounts(
    'get',
    '/accounts/overview',
    'Totals across the accounts in scope (staff; accounts.view)',
    { result: accountsOverviewSchema },
  );
  accounts('get', '/accounts', 'One line per distributor, most owed first (staff; accounts.view)', {
    list: accountSummarySchema,
  });
  accounts('get', '/accounts/{id}', 'A statement, newest entry first (staff; accounts.view)', {
    result: accountStatementSchema,
  });
  accounts(
    'post',
    '/accounts/{id}/payments',
    'Record a payment: credit on the account (DEC-061); Idempotency-Key honoured (accounts.payments.record)',
    { body: paymentInputSchema, result: accountStatementSchema },
  );
  accounts(
    'post',
    '/payments/intents',
    'Ask to pay an order (optionally using credit first) or the whole outstanding; 409 NOTHING_TO_PAY / COVERED_BY_CREDIT (distributor)',
    { body: createPaymentIntentSchema, result: paymentIntentSchema },
  );
  accounts(
    'get',
    '/payments/intents/{id}',
    'A payment request and, once paid, its receipt; expires after 15 minutes',
    { result: paymentIntentSchema },
  );
  accounts(
    'get',
    '/payments/options/{orderId}',
    'What is left to pay on an order and the credit that could be used (distributor)',
    { result: orderPaymentOptionsSchema },
  );
  accounts(
    'post',
    '/payments/credit',
    'Pay an order from credit (DEC-061); paid in full confirms it (distributor)',
    { body: useCreditSchema, result: orderPaymentOptionsSchema },
  );
  accounts(
    'post',
    '/orders/{id}/payment-request',
    'Staff ask for the balance of an order (DEC-060; accounts.payments.record)',
    { result: paymentIntentSchema },
  );
  area('Dashboard')(
    'get',
    '/dashboard/distributor',
    "The distributor's Home (dashboard.distributor.view)",
    { result: distributorDashboardSchema },
  );
  const stock = area('Stock');
  stock('get', '/stock', 'The stock register for a business date (stock.view)', {
    result: stockRegisterSchema,
  });
  stock('get', '/grns', 'Goods received notes, newest first (grn.view)', {
    result: z.array(grnSchema),
  });
  stock('get', '/grns/{id}', 'A goods received note (grn.view)', { result: grnSchema });
  stock(
    'get',
    '/grns/expected',
    'What was ordered for a delivery, per product: the GRN reference (grn.view)',
  );
  stock('post', '/grns', 'Record goods received, as a draft or posted (grn.create)', {
    body: grnInputSchema,
    result: grnSchema,
  });
  stock('put', '/grns/{id}', 'Change a draft, or post it (grn.create)', {
    body: grnInputSchema,
    result: grnSchema,
  });
  stock('post', '/grns/{id}/cancel', 'Cancel with a reason (grn.cancel)', {
    body: grnCancelSchema,
    result: grnSchema,
  });
  stock(
    'put',
    '/grns/{id}/signature',
    "DEC-075: the receiver's signature on a GRN (grn.create; replacing it on a posted GRN needs grn.cancel)",
    { body: signGrnSchema, result: grnSchema },
  );
  stock('post', '/stock/adjust', 'A correction or opening stock, with a reason (stock.adjust)', {
    body: stockAdjustInputSchema,
  });
  area('Dashboard')(
    'get',
    '/dashboard/admin',
    'The staff Home for a delivery day (dashboard.admin.view)',
    { result: adminDashboardSchema },
  );
  const uploads = area('Masters upload');
  uploads(
    'get',
    '/imports/{kind}/template',
    'The Excel template with today’s records and the codes (the permission that creates that master)',
  );
  uploads(
    'post',
    '/imports/{kind}/preview',
    'Check an upload (multipart file); nothing changes yet',
    { result: masterImportPreviewSchema },
  );
  uploads(
    'post',
    '/imports/{kind}/commit',
    'Apply it; rows are checked again (Idempotency-Key honoured)',
    { body: masterImportCommitSchema, result: masterImportResultSchema },
  );
  area('Catalogue')(
    'get',
    '/prices/import/template',
    'The price sheet with current base prices (prices.manage)',
  );
  const inbox = area('Notifications');
  inbox(
    'get',
    '/notifications',
    "One's own notifications, unread first then newest (?unread=true)",
    { list: notificationSchema },
  );
  inbox('get', '/notifications/unread-count', 'How many are unread');
  inbox('post', '/notifications/read-all', 'Mark all read');
  inbox('post', '/notifications/{id}/read', 'Mark one read');
  inbox('get', '/announcements', 'Announcements sent, newest first (announcements.send)', {
    list: announcementSchema,
  });
  inbox(
    'post',
    '/announcements',
    'Send to all active distributors, some routes or some distributors; inbox and phones (announcements.send)',
    { body: announcementInputSchema, result: announcementSchema },
  );
  const crates = area('Crates');
  crates('get', '/crates/balances', 'Crates held, largest first (crates.view)', {
    list: crateBalanceSchema,
  });
  crates(
    'post',
    '/crates/returns',
    'A shop returned crates; clientRef de-duplicates offline records (distributor; crates.create)',
    { body: retailerCrateTxnSchema, result: crateTxnSchema },
  );
  crates('post', '/crates/issues', 'Crates left at a shop (distributor; crates.create)', {
    body: retailerCrateTxnSchema,
    result: crateTxnSchema,
  });
  crates(
    'post',
    '/crates/dairy-movements',
    'Dairy issue or return; one issue per order (crates.dairy)',
    { body: dairyCrateTxnSchema, result: crateTxnSchema },
  );
  crates(
    'post',
    '/crates/adjustments',
    'Opening balance or correction, signed, with a reason (crates.adjust)',
    { body: crateAdjustmentSchema, result: crateTxnSchema },
  );
  crates('get', '/crates/transactions', 'The crate ledger (crates.view)', { list: crateTxnSchema });
  crates('get', '/crates/transactions/{id}', 'One movement (crates.view)', {
    result: crateTxnSchema,
  });
  crates(
    'post',
    '/crates/transactions/{id}/cancel',
    "The distributor's own submitted return, the same day (crates.cancel)",
    { result: crateTxnSchema },
  );
  crates(
    'post',
    '/crates/transactions/{id}/verify',
    'Verify or reject a submitted return; a correction needs remarks (crates.verify)',
    { body: crateVerifySchema, result: crateTxnSchema },
  );
  crates('get', '/crates/daily', 'Day-by-day crate movement for a distributor (crates.view)', {
    result: crateDailySchema,
  });
  const reports = area('Reports');
  reports(
    'get',
    '/reports/{code}',
    'A report: daily-orders, cycle-summary, monthly-orders, product-wise, distributor-wise, route-wise, delivery, cancelled-orders, crate-movements, crate-balances, distributor-performance (reports.view; distributors their own, eight of them)',
    { result: reportResultSchema },
  );
  reports(
    'post',
    '/reports/{code}/exports',
    'Excel or PDF; over 5,000 rows the worker makes it and tells the person (reports.export)',
    { body: exportRequestSchema, result: exportJobSchema },
  );
  reports('get', '/reports/exports', "One's last 20 exports (reports.export)", {
    result: z.array(exportJobSchema),
  });
  reports('get', '/reports/exports/{id}', 'One export (reports.export)', {
    result: exportJobSchema,
  });
  reports(
    'get',
    '/reports/exports/{id}/file',
    'The file, for 24 hours; then 410 EXPORT_EXPIRED (reports.export)',
  );
  const assistantArea = area('Assistant');
  assistantArea(
    'post',
    '/assistant/messages',
    'Ask the assistant; the whole reply at once (assistant.use)',
    { body: assistantMessageInputSchema, result: assistantReplySchema },
  );
  assistantArea(
    'post',
    '/assistant/messages/stream',
    'Ask and watch it written: Server-Sent Events, each data one of AssistantStreamEvent (assistant.use)',
    { body: assistantMessageInputSchema, result: assistantStreamEventSchema },
  );

  // DEC-070: system health, incidents and errors.
  const watch = area('Monitoring');
  watch(
    'get',
    '/monitoring',
    'Every part of the system, open and recent incidents, errors (monitoring.view)',
    {
      result: monitoringOverviewSchema,
    },
  );
  watch('post', '/monitoring/check', 'Check every part now (monitoring.view)', {
    result: monitoringOverviewSchema,
  });
  watch(
    'post',
    '/monitoring/stream',
    'Live: Server-Sent Events, each data one of MonitoringEvent; stays open (monitoring.view)',
    { result: monitoringEventSchema },
  );
  watch(
    'post',
    '/monitoring/errors/{id}/resolve',
    'Mark an error resolved; it reopens if it comes back (monitoring.view)',
    {
      result: errorIssueSchema,
    },
  );
  watch(
    'post',
    '/monitoring/client-errors',
    'Report an error the web or phone app hit (anyone; 30 a minute); 204',
    {
      body: clientErrorSchema,
    },
  );

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Shwetdhara Distributor Management API',
      version,
      description:
        'REST API under /api/v1. Responses use the envelope { data } / { data, meta } / { error }.',
    },
    servers: [{ url: '/api/v1' }],
  });
}
