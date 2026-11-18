/**
 * Mock notification outbox and inbox (FR-NTF-01, FR-NTF-03, FR-NTF-05,
 * SRS §8.10). Every event writes the text in both languages; clients show
 * the reader's language. In the real system an outbox worker does this and
 * also sends Expo push (WORKFLOWS.md §6).
 */
import { http } from 'msw';
import { announcementInputSchema, type Notification, type Permission } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import type { StoredAnnouncement, StoredNotification } from './notifications-data';
import {
  API,
  fail,
  invalid,
  latency,
  ok,
  page,
  readJson,
  requirePermission,
  requireUser,
} from './respond';
import { audit, db, nextId, permissionsOf, persist } from './store';

interface Text {
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
}

function push(
  userIds: number[],
  type: string,
  text: Text,
  entityType: string | null,
  entityId: string | number | null,
) {
  const state = db();
  let id = nextId(state.notifications);
  const createdAt = new Date().toISOString();
  for (const userId of new Set(userIds)) {
    state.notifications.push({
      id: id++,
      userId,
      type,
      ...text,
      entityType,
      entityId: entityId === null ? null : String(entityId),
      readAt: null,
      createdAt,
    });
  }
}

const loginsOf = (distributorId: number) =>
  db()
    .users.filter((u) => u.distributorId === distributorId)
    .map((u) => u.id);

/** Staff who should hear about something (by permission). */
const staffWith = (permission: Permission) =>
  db()
    .users.filter(
      (u) =>
        u.userType === 'STAFF' &&
        (u.status ?? 'ACTIVE') === 'ACTIVE' &&
        permissionsOf(u).includes(permission),
    )
    .map((u) => u.id);

const ORDER_TEXT: Record<string, [string, string, string, string]> = {
  SUBMITTED: [
    'Order placed',
    'ऑर्डर दिया गया',
    'Order {n} for {c} delivery on {d} has been placed.',
    'ऑर्डर {n} ({c}, {d}) दिया गया है।',
  ],
  CONFIRMED: [
    'Order confirmed',
    'ऑर्डर की पुष्टि हुई',
    'Order {n} for {d} is confirmed and will be prepared.',
    'ऑर्डर {n} ({d}) की पुष्टि हो गई है, इसे तैयार किया जाएगा।',
  ],
  PAID_CONFIRMED: [
    'Payment received: order confirmed',
    'भुगतान मिला: ऑर्डर की पुष्टि हुई',
    'Order {n} for {d} is paid in full and confirmed. It can no longer be changed or cancelled.',
    'ऑर्डर {n} ({d}) का पूरा भुगतान हो गया और इसकी पुष्टि हो गई है। अब इसे बदला या रद्द नहीं किया जा सकता।',
  ],
  REJECTED: [
    'Order rejected',
    'ऑर्डर अस्वीकृत',
    'Order {n} was rejected: {r}',
    'ऑर्डर {n} अस्वीकृत हुआ: {r}',
  ],
  DISPATCHED: [
    'Order dispatched',
    'ऑर्डर रवाना हुआ',
    'Order {n} has left for delivery.',
    'ऑर्डर {n} डिलीवरी के लिए निकल गया है।',
  ],
  DELIVERED: [
    'Order delivered',
    'ऑर्डर डिलीवर हुआ',
    'Order {n} has been delivered. Please accept the delivery in the app; new orders wait until you do.',
    'ऑर्डर {n} डिलीवर हो गया है। कृपया ऐप में डिलीवरी स्वीकार करें; तब तक नया ऑर्डर नहीं दिया जा सकेगा।',
  ],
  CANCELLED: [
    'Order cancelled by the dairy',
    'डेयरी ने ऑर्डर रद्द किया',
    'Order {n} was cancelled: {r}',
    'ऑर्डर {n} रद्द हुआ: {r}',
  ],
  CHANGED: [
    'Order changed by the dairy',
    'डेयरी ने ऑर्डर बदला',
    'The dairy changed order {n}: {r}',
    'डेयरी ने ऑर्डर {n} बदला: {r}',
  ],
};

const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w)\}/g, (_, k: string) => v[k] ?? '');

/** Order events for the distributor (SRS §8.10). */
export function notifyOrder(
  order: {
    id: number;
    orderNumber: string | null;
    distributorId: number;
    cycleCode: string;
    deliveryDate: string;
  },
  event: keyof typeof ORDER_TEXT,
  reason?: string | null,
) {
  const [tEn, tHi, bEn, bHi] = ORDER_TEXT[event]!;
  const v = {
    n: order.orderNumber ?? '',
    c: order.cycleCode,
    d: order.deliveryDate,
    r: reason ?? '',
  };
  push(
    loginsOf(order.distributorId),
    `order.${event.toLowerCase()}`,
    { titleEn: tEn, titleHi: tHi, bodyEn: fill(bEn, v), bodyHi: fill(bHi, v) },
    'order',
    order.id,
  );
}

const rupees = (amount: string) =>
  `₹${Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Short delivery: the missing units are credited to the account (Q-29). */
export function notifyShortSupply(
  order: { id: number; orderNumber: string | null; distributorId: number },
  units: number,
  credit: string,
) {
  const n = order.orderNumber ?? '';
  push(
    loginsOf(order.distributorId),
    'account.credit',
    {
      titleEn: 'Short supply credited',
      titleHi: 'कम सप्लाई का क्रेडिट मिला',
      bodyEn: `${units} units of order ${n} were not delivered. ${rupees(credit)} has been credited to your account.`,
      bodyHi: `ऑर्डर ${n} की ${units} यूनिट डिलीवर नहीं हुईं। ${rupees(credit)} आपके खाते में क्रेडिट किए गए हैं।`,
    },
    'order',
    order.id,
  );
}

/** DEC-060: the dairy asks for what is left to pay on an order it increased. */
export function notifyBalanceRequested(
  order: { id: number; orderNumber: string | null; distributorId: number },
  amount: string,
  fromCredit: string,
) {
  const n = order.orderNumber ?? '';
  const usedEn =
    Number(fromCredit) > 0 ? ` ${rupees(fromCredit)} of your credit has been used.` : '';
  const usedHi = Number(fromCredit) > 0 ? ` आपके क्रेडिट से ${rupees(fromCredit)} लगाए गए हैं।` : '';
  push(
    loginsOf(order.distributorId),
    'account.balance_requested',
    {
      titleEn: 'Balance to pay',
      titleHi: 'बकाया भुगतान',
      bodyEn: `Order ${n} was increased.${usedEn} Please pay the balance of ${rupees(amount)} from the order.`,
      bodyHi: `ऑर्डर ${n} बढ़ाया गया है।${usedHi} कृपया ऑर्डर से ${rupees(amount)} का बकाया भुगतान करें।`,
    },
    'order',
    order.id,
  );
}

/** DEC-060: what a staff edit did to the money on an already paid order. */
export function notifyEditMoney(
  order: { id: number; orderNumber: string | null; distributorId: number },
  change: { credited: string; balance: string },
) {
  const n = order.orderNumber ?? '';
  if (Number(change.credited) > 0)
    push(
      loginsOf(order.distributorId),
      'account.credit',
      {
        titleEn: 'Amount credited',
        titleHi: 'राशि क्रेडिट हुई',
        bodyEn: `Order ${n} was reduced. ${rupees(change.credited)} you paid for it has been credited to your account.`,
        bodyHi: `ऑर्डर ${n} कम किया गया। इसके लिए दिए गए ${rupees(change.credited)} आपके खाते में क्रेडिट किए गए हैं।`,
      },
      'order',
      order.id,
    );
  if (Number(change.balance) > 0)
    push(
      loginsOf(order.distributorId),
      'account.balance_due',
      {
        titleEn: 'Order increased: balance to pay',
        titleHi: 'ऑर्डर बढ़ा: बकाया भुगतान',
        bodyEn: `Order ${n} was increased. ${rupees(change.balance)} is left to pay. You can use your credit when you pay.`,
        bodyHi: `ऑर्डर ${n} बढ़ाया गया। ${rupees(change.balance)} का भुगतान बाकी है। भुगतान करते समय आप अपने क्रेडिट का उपयोग कर सकते हैं।`,
      },
      'order',
      order.id,
    );
}

export function notifyPayment(distributorId: number, amount: string, date: string) {
  push(
    loginsOf(distributorId),
    'account.payment',
    {
      titleEn: 'Payment received',
      titleHi: 'भुगतान प्राप्त हुआ',
      bodyEn: `We have recorded your payment of ${rupees(amount)} dated ${date}. Thank you.`,
      bodyHi: `${date} का आपका ${rupees(amount)} का भुगतान दर्ज कर लिया गया है। धन्यवाद।`,
    },
    'account',
    distributorId,
  );
}

/** The dairy kept this distributor's order window open past the cutoff (DEC-057). */
export function notifyWindowOpened(distributorId: number, until: string, deliveryDate: string) {
  const time = new Date(until).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  push(
    loginsOf(distributorId),
    'order.window_opened',
    {
      titleEn: `You can order until ${time}`,
      titleHi: `आप ${time} तक ऑर्डर कर सकते हैं`,
      bodyEn: `The dairy kept ordering open for you for the ${deliveryDate} delivery. Place or change your order before ${time}.`,
      bodyHi: `डेयरी ने ${deliveryDate} की डिलीवरी के लिए आपके लिए ऑर्डर खुला रखा है। ${time} से पहले ऑर्डर दें या बदलें।`,
    },
    'order_window',
    deliveryDate,
  );
}

/** Staff accepted a delivery for the distributor (D-14). */
export function notifyAcceptedForYou(
  order: { id: number; orderNumber: string | null; distributorId: number },
  staffName: string,
  reason: string,
) {
  const n = order.orderNumber ?? '';
  push(
    loginsOf(order.distributorId),
    'order.accepted_for_you',
    {
      titleEn: 'Delivery accepted for you',
      titleHi: 'आपकी ओर से डिलीवरी स्वीकार की गई',
      bodyEn: `${staffName} accepted the delivery of order ${n} on your behalf: ${reason}`,
      bodyHi: `${staffName} ने आपकी ओर से ऑर्डर ${n} की डिलीवरी स्वीकार की: ${reason}`,
    },
    'order',
    order.id,
  );
}

export function notifyRegistration(distributorId: number, approved: boolean, detail: string) {
  push(
    loginsOf(distributorId),
    approved ? 'registration.approved' : 'registration.rejected',
    approved
      ? {
          titleEn: 'Welcome aboard',
          titleHi: 'स्वागत है',
          bodyEn: `Your registration is approved. Your distributor code is ${detail}. You can start ordering now.`,
          bodyHi: `आपका पंजीकरण मंज़ूर हुआ। आपका वितरक कोड ${detail} है। अब आप ऑर्डर दे सकते हैं।`,
        }
      : {
          titleEn: 'Registration not approved',
          titleHi: 'पंजीकरण मंज़ूर नहीं हुआ',
          bodyEn: `Reason: ${detail}. Please correct and resubmit.`,
          bodyHi: `कारण: ${detail}। कृपया सुधार कर फिर जमा करें।`,
        },
    'distributor',
    distributorId,
  );
}

/** Staff hear about new applications to review. */
export function notifyNewApplication(distributorId: number, firmName: string, mobile: string) {
  push(
    staffWith('distributors.approve'),
    'registration.submitted',
    {
      titleEn: 'New registration to review',
      titleHi: 'जाँच के लिए नया पंजीकरण',
      bodyEn: `${firmName} (${formatIndianMobile(mobile)}) has applied to become a distributor.`,
      bodyHi: `${firmName} (${formatIndianMobile(mobile)}) ने वितरक बनने के लिए आवेदन किया है।`,
    },
    'distributor',
    distributorId,
  );
}

export function notifyDocument(
  distributorId: number,
  documentName: string,
  verified: boolean,
  remarks: string | null,
) {
  push(
    loginsOf(distributorId),
    verified ? 'document.verified' : 'document.rejected',
    verified
      ? {
          titleEn: 'Document verified',
          titleHi: 'दस्तावेज़ सत्यापित',
          bodyEn: `${documentName} has been verified.`,
          bodyHi: `${documentName} सत्यापित हो गया है।`,
        }
      : {
          titleEn: 'Document rejected',
          titleHi: 'दस्तावेज़ अस्वीकृत',
          bodyEn: `${documentName} was rejected: ${remarks ?? ''}. Please upload it again.`,
          bodyHi: `${documentName} अस्वीकृत हुआ: ${remarks ?? ''}। कृपया फिर अपलोड करें।`,
        },
    'document',
    distributorId,
  );
}

export function notifyCrateReturn(
  distributorId: number,
  txnId: number,
  txnNumber: string,
  verified: boolean,
  remarks: string | null,
) {
  push(
    loginsOf(distributorId),
    verified ? 'crates.verified' : 'crates.rejected',
    verified
      ? {
          titleEn: 'Crate return verified',
          titleHi: 'क्रेट वापसी सत्यापित',
          bodyEn: `Return ${txnNumber} was verified${remarks ? `: ${remarks}` : '.'}`,
          bodyHi: `वापसी ${txnNumber} सत्यापित हुई${remarks ? `: ${remarks}` : '।'}`,
        }
      : {
          titleEn: 'Crate return rejected',
          titleHi: 'क्रेट वापसी अस्वीकृत',
          bodyEn: `Return ${txnNumber} was rejected: ${remarks ?? ''}`,
          bodyHi: `वापसी ${txnNumber} अस्वीकृत हुई: ${remarks ?? ''}`,
        },
    'crate_txn',
    txnId,
  );
}

/** FR-RPT-11: a background export is ready to download. */
export function notifyExportReady(userId: number, jobId: number, reportCode: string) {
  push(
    [userId],
    'report.export_ready',
    {
      titleEn: 'Your report is ready',
      titleHi: 'आपकी रिपोर्ट तैयार है',
      bodyEn: `The ${reportCode} export is ready. The download link works for 24 hours.`,
      bodyHi: `${reportCode} एक्सपोर्ट तैयार है। डाउनलोड लिंक 24 घंटे चलेगा।`,
    },
    'export',
    jobId,
  );
}

function toNotification({ userId: _, ...n }: StoredNotification): Notification {
  return n;
}

export const notificationHandlers = [
  http.get(`${API}/notifications/unread-count`, async ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    return ok({
      count: db().notifications.filter((n) => n.userId === user.id && !n.readAt).length,
    });
  }),

  http.get(`${API}/notifications`, async ({ request }) => {
    await latency();
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const unreadOnly = url.searchParams.get('unread') === 'true';
    // FR-NTF-01: unread first, then newest first.
    const rows = db()
      .notifications.filter((n) => n.userId === user.id && (!unreadOnly || !n.readAt))
      .sort(
        (a, b) =>
          Number(!!a.readAt) - Number(!!b.readAt) ||
          b.createdAt.localeCompare(a.createdAt) ||
          b.id - a.id,
      );
    const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
    return page(rows.map(toNotification), pageNo, pageSize);
  }),

  http.post(`${API}/notifications/read-all`, async ({ request }) => {
    await latency();
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const now = new Date().toISOString();
    for (const n of db().notifications) if (n.userId === user.id && !n.readAt) n.readAt = now;
    persist();
    return ok(undefined);
  }),

  http.post(`${API}/notifications/:id/read`, async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const n = db().notifications.find((x) => x.id === Number(params.id) && x.userId === user.id);
    if (!n) return fail(404, 'NOT_FOUND', 'Not found');
    n.readAt ??= new Date().toISOString();
    persist();
    return ok(undefined);
  }),

  http.get(`${API}/announcements`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'announcements.send');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const rows = [...db().announcements].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
    return page(
      rows.map(({ targetIds: _, ...a }) => a),
      pageNo,
      20,
    );
  }),

  http.post(`${API}/announcements`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'announcements.send');
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const parsed = announcementInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const state = db();
    const active = state.distributors.filter((d) => d.status === 'ACTIVE');
    const target = v.target;
    const chosen =
      target.kind === 'ALL'
        ? active
        : target.kind === 'ROUTES'
          ? active.filter((d) => d.routeIds.some((t) => target.routeIds.includes(t)))
          : active.filter((d) => target.distributorIds.includes(d.id));
    const targetIds =
      target.kind === 'ALL'
        ? []
        : target.kind === 'ROUTES'
          ? target.routeIds
          : target.distributorIds;
    const targetNames =
      target.kind === 'ROUTES'
        ? target.routeIds.map((id) => state.routes.find((t) => t.id === id)?.nameEn ?? '')
        : target.kind === 'DISTRIBUTORS'
          ? target.distributorIds.map(
              (id) => state.distributors.find((d) => d.id === id)?.firmName ?? '',
            )
          : [];
    const recipients = chosen.flatMap((d) => loginsOf(d.id));
    const a: StoredAnnouncement = {
      id: nextId(state.announcements),
      titleEn: v.titleEn,
      titleHi: v.titleHi,
      bodyEn: v.bodyEn,
      bodyHi: v.bodyHi,
      targetKind: target.kind,
      targetIds,
      targetNames,
      recipientCount: chosen.length,
      sentByName: user.fullName,
      createdAt: new Date().toISOString(),
    };
    state.announcements.push(a);
    push(
      recipients,
      'announcement',
      { titleEn: v.titleEn, titleHi: v.titleHi, bodyEn: v.bodyEn, bodyHi: v.bodyHi },
      'announcement',
      a.id,
    );
    audit(user, 'announcement.send', 'announcement', a.id, null, {
      titleEn: a.titleEn,
      targetKind: a.targetKind,
      recipients: chosen.length,
    });
    const { targetIds: _, ...body } = a;
    if (key) state.idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),
];

/** The dispatcher sent more or less than ordered (DEC-048): what changes on the account. */
export function notifyDispatchChange(
  order: { id: number; orderNumber: string | null; distributorId: number },
  change: { extraUnits: number; extra: string; shortUnits: number; credit: string; reason: string },
) {
  const n = order.orderNumber ?? '';
  const en: string[] = [];
  const hi: string[] = [];
  if (change.extraUnits > 0) {
    en.push(`${change.extraUnits} extra pieces (${rupees(change.extra)} added to your account)`);
    hi.push(`${change.extraUnits} अतिरिक्त नग (${rupees(change.extra)} आपके खाते में जुड़े)`);
  }
  if (change.shortUnits > 0) {
    en.push(`${change.shortUnits} fewer pieces (${rupees(change.credit)} credited)`);
    hi.push(`${change.shortUnits} नग कम (${rupees(change.credit)} क्रेडिट)`);
  }
  push(
    loginsOf(order.distributorId),
    'order.dispatch_changed',
    {
      titleEn: 'Dispatch quantity changed',
      titleHi: 'डिस्पैच मात्रा बदली',
      bodyEn: `Order ${n} is being sent with ${en.join(' and ') || 'the ordered quantities'}. Reason: ${change.reason}`,
      bodyHi: `ऑर्डर ${n} ${hi.join(' और ') || 'ऑर्डर की गई मात्रा'} के साथ भेजा जा रहा है। कारण: ${change.reason}`,
    },
    'order',
    order.id,
  );
}

/** DEC-071: a vehicle is on its way with part or all of the order. */
export function notifyDispatchSlip(
  order: { id: number; orderNumber: string | null; distributorId: number },
  c: { slip: string; vehicle: string; transporter: string; crates: number },
) {
  const n = order.orderNumber ?? '';
  push(
    loginsOf(order.distributorId),
    'order.dispatch_slip',
    {
      titleEn: 'Your delivery is on its way',
      titleHi: 'आपकी डिलीवरी रवाना हुई',
      bodyEn: `Vehicle ${c.vehicle} (${c.transporter}) carries ${c.crates} crates of order ${n}. Dispatch slip ${c.slip}.`,
      bodyHi: `गाड़ी ${c.vehicle} (${c.transporter}) में ऑर्डर ${n} के ${c.crates} क्रेट हैं। डिस्पैच पर्ची ${c.slip}।`,
    },
    'order',
    order.id,
  );
}
