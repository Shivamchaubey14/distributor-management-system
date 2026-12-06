/**
 * Copying assistant chats as plain text, as WhatsApp does: one message on its
 * own, or several (or the whole chat) with who said what. Buttons, links and
 * the "how I found it" steps are left out; tables come out one row per line.
 */
import * as Clipboard from 'expo-clipboard';
import type { AssistantBlock, AssistantReply } from '@dms/contracts';

export type ChatLine =
  { from: 'user'; text: string } | { from: 'assistant'; reply: AssistantReply };

const rupees = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function blockText(b: AssistantBlock): string | null {
  switch (b.type) {
    case 'text':
      return b.text;
    case 'stats':
      return b.items.map((s) => `${s.label}: ${s.value}`).join('\n');
    case 'table':
      return [
        b.title,
        b.columns.map((c) => c.label).join(' | '),
        ...b.rows.map((r) => b.columns.map((c) => String(r[c.key] ?? '')).join(' | ')),
      ].join('\n');
    case 'chart':
      return [
        b.title,
        ...b.points.map((p) => `${p.label}: ${b.unit === 'money' ? rupees(p.value) : p.value}`),
      ].join('\n');
    case 'draft':
      return `${b.title}\n${b.text}`;
    case 'action':
      return [b.title, ...b.lines.map((l) => `${l.label}: ${l.value}`)].join('\n');
    case 'pay':
      return `${b.label}: ${rupees(Number(b.amount))}`;
    case 'document':
      return b.label;
    case 'link':
      return null;
  }
}

/** One message as plain text. */
export function messageText(m: ChatLine): string {
  if (m.from === 'user') return m.text;
  return m.reply.blocks
    .map(blockText)
    .filter((x): x is string => !!x && x.trim() !== '')
    .join('\n\n');
}

/** One message alone; several with "You:" and "Assistant:" before each. */
export function chatText(lines: ChatLine[], names: { you: string; assistant: string }): string {
  if (lines.length === 1) return messageText(lines[0]!);
  return lines
    .map((m) => `${m.from === 'user' ? names.you : names.assistant}:\n${messageText(m)}`)
    .join('\n\n');
}

/** Puts text on the phone's clipboard; false when it could not. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}
