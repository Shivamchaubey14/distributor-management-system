/**
 * What distributors are told about their orders (SRS §8.10), word for word
 * as the demo told them, in English and Hindi.
 */
import type { NotificationText } from '../../core/notify';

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

export const rupees = (amount: string) =>
  `₹${Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function orderText(
  event: keyof typeof ORDER_TEXT | string,
  o: { orderNumber: string | null; cycleCode: string; deliveryDate: string },
  reason?: string | null,
): NotificationText {
  const [titleEn, titleHi, bEn, bHi] = ORDER_TEXT[event]!;
  const v = { n: o.orderNumber ?? '', c: o.cycleCode, d: o.deliveryDate, r: reason ?? '' };
  return { titleEn, titleHi, bodyEn: fill(bEn, v), bodyHi: fill(bHi, v) };
}

export const shortSupplyText = (n: string, units: number, credit: string): NotificationText => ({
  titleEn: 'Short supply credited',
  titleHi: 'कम सप्लाई का क्रेडिट मिला',
  bodyEn: `${units} units of order ${n} were not delivered. ${rupees(credit)} has been credited to your account.`,
  bodyHi: `ऑर्डर ${n} की ${units} यूनिट डिलीवर नहीं हुईं। ${rupees(credit)} आपके खाते में क्रेडिट किए गए हैं।`,
});

export const creditedText = (n: string, amount: string): NotificationText => ({
  titleEn: 'Amount credited',
  titleHi: 'राशि क्रेडिट हुई',
  bodyEn: `Order ${n} was reduced. ${rupees(amount)} you paid for it has been credited to your account.`,
  bodyHi: `ऑर्डर ${n} कम किया गया। इसके लिए दिए गए ${rupees(amount)} आपके खाते में क्रेडिट किए गए हैं।`,
});

export const balanceDueText = (n: string, amount: string): NotificationText => ({
  titleEn: 'Order increased: balance to pay',
  titleHi: 'ऑर्डर बढ़ा: बकाया भुगतान',
  bodyEn: `Order ${n} was increased. ${rupees(amount)} is left to pay. You can use your credit when you pay.`,
  bodyHi: `ऑर्डर ${n} बढ़ाया गया। ${rupees(amount)} का भुगतान बाकी है। भुगतान करते समय आप अपने क्रेडिट का उपयोग कर सकते हैं।`,
});

export function windowOpenedText(until: Date, deliveryDate: string): NotificationText {
  const time = until.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  return {
    titleEn: `You can order until ${time}`,
    titleHi: `आप ${time} तक ऑर्डर कर सकते हैं`,
    bodyEn: `The dairy kept ordering open for you for the ${deliveryDate} delivery. Place or change your order before ${time}.`,
    bodyHi: `डेयरी ने ${deliveryDate} की डिलीवरी के लिए आपके लिए ऑर्डर खुला रखा है। ${time} से पहले ऑर्डर दें या बदलें।`,
  };
}

export const acceptedForYouText = (
  n: string,
  staffName: string,
  reason: string,
): NotificationText => ({
  titleEn: 'Delivery accepted for you',
  titleHi: 'आपकी ओर से डिलीवरी स्वीकार की गई',
  bodyEn: `${staffName} accepted the delivery of order ${n} on your behalf: ${reason}`,
  bodyHi: `${staffName} ने आपकी ओर से ऑर्डर ${n} की डिलीवरी स्वीकार की: ${reason}`,
});

export function dispatchChangeText(
  n: string,
  c: { extraUnits: number; extra: string; shortUnits: number; credit: string; reason: string },
): NotificationText {
  const en: string[] = [];
  const hi: string[] = [];
  if (c.extraUnits > 0) {
    en.push(`${c.extraUnits} extra pieces (${rupees(c.extra)} added to your account)`);
    hi.push(`${c.extraUnits} अतिरिक्त नग (${rupees(c.extra)} आपके खाते में जुड़े)`);
  }
  if (c.shortUnits > 0) {
    en.push(`${c.shortUnits} fewer pieces (${rupees(c.credit)} credited)`);
    hi.push(`${c.shortUnits} नग कम (${rupees(c.credit)} क्रेडिट)`);
  }
  return {
    titleEn: 'Dispatch quantity changed',
    titleHi: 'डिस्पैच मात्रा बदली',
    bodyEn: `Order ${n} is being sent with ${en.join(' and ') || 'the ordered quantities'}. Reason: ${c.reason}`,
    bodyHi: `ऑर्डर ${n} ${hi.join(' और ') || 'ऑर्डर की गई मात्रा'} के साथ भेजा जा रहा है। कारण: ${c.reason}`,
  };
}

/** DEC-071: a vehicle is on its way with part or all of the order. */
export function dispatchSlipText(
  n: string,
  c: { slip: string; vehicle: string; transporter: string; crates: number },
): NotificationText {
  return {
    titleEn: 'Your delivery is on its way',
    titleHi: 'आपकी डिलीवरी रवाना हुई',
    bodyEn: `Vehicle ${c.vehicle} (${c.transporter}) carries ${c.crates} crates of order ${n}. Dispatch slip ${c.slip}.`,
    bodyHi: `गाड़ी ${c.vehicle} (${c.transporter}) में ऑर्डर ${n} के ${c.crates} क्रेट हैं। डिस्पैच पर्ची ${c.slip}।`,
  };
}
