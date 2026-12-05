/**
 * The demo's answers, streamed as the real service streams them
 * (assistantStreamEventSchema): the steps, the opening text a few words at a
 * time, then the whole reply. So the assistant page looks and behaves the same
 * on the demo data as with the local model.
 */
import type { AssistantReply, AssistantStreamEvent } from '@dms/contracts';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Writing pace; instant under tests. */
const PACE = import.meta.env.MODE === 'test' ? 0 : 35;

export function sseResponse(events: (emit: (e: AssistantStreamEvent) => void) => Promise<void>) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: AssistantStreamEvent) =>
        controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      try {
        await events(emit);
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  });
}

/** Stream a finished reply: steps, the opening text word by word, then the reply. */
export function streamReply(reply: AssistantReply, steps: string[]) {
  return sseResponse(async (emit) => {
    for (const text of steps) {
      emit({ type: 'status', text });
      await pause(PACE * 6);
    }
    const first = reply.blocks[0];
    if (first?.type === 'text') {
      const words = first.text.match(/\S+\s*/g) ?? [];
      for (let i = 0; i < words.length; i += 2) {
        emit({ type: 'delta', text: words.slice(i, i + 2).join('') });
        await pause(PACE);
      }
    }
    emit({ type: 'reply', reply });
  });
}
