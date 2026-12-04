/**
 * The dispatch slip's PDF on the phone (DEC-071): the page from
 * dispatch-slip-html.ts, made into a PDF and shared (Files, WhatsApp, email)
 * by lib/share-pdf.ts. In the web preview the print dialog opens instead.
 */
import type { DispatchSlip } from '@dms/contracts';
import type { Language } from '@dms/domain';
import { dispatchSlipHtml, slipFileName } from './dispatch-slip-html';
import { sharePdf } from './share-pdf';

type TFunction = (key: string, options?: Record<string, unknown>) => string;

/** Make the slip's PDF and open the share sheet. */
export function shareDispatchSlipPdf(
  slip: DispatchSlip,
  lang: Language,
  t: TFunction,
): Promise<void> {
  return sharePdf(dispatchSlipHtml(slip, lang, t), slipFileName(slip));
}
