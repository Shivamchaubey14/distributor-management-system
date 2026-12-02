import {
  assistantReplySchema,
  assistantStreamEventSchema,
  type AssistantReply,
  type AssistantStreamEvent,
  type AssistantBlock,
  type AssistantMessageInput,
} from '@dms/contracts';
import { ApiError, type ApiClient } from './http';

type Action = Extract<AssistantBlock, { type: 'action' }>;

/** The AI assistant (DEC-066). */
export function assistantApi(client: ApiClient) {
  return {
    /** Ask in plain words; the reply is blocks to show. */
    send: (input: AssistantMessageInput) =>
      client.request('POST', '/assistant/messages', { body: input, schema: assistantReplySchema }),
    /**
     * Ask and watch the answer being written (Server-Sent Events): each step,
     * the text as it arrives, then the whole reply, which is also returned.
     */
    async stream(
      input: AssistantMessageInput,
      onEvent: (event: AssistantStreamEvent) => void,
      signal?: AbortSignal,
    ): Promise<AssistantReply> {
      let reply: AssistantReply | null = null;
      let failed: ApiError | null = null;
      await client.stream('/assistant/messages/stream', {
        body: input,
        signal,
        onEvent: (data) => {
          const event = assistantStreamEventSchema.safeParse(data);
          if (!event.success) return;
          if (event.data.type === 'reply') reply = event.data.reply;
          if (event.data.type === 'error')
            failed = new ApiError(503, 'SERVICE_UNAVAILABLE', event.data.message);
          onEvent(event.data);
        },
      });
      if (failed) throw failed;
      if (!reply) throw new ApiError(200, 'INVALID_RESPONSE', 'The answer ended without a reply');
      return reply;
    },
    /**
     * Run an action the assistant proposed, once the user confirms it: the
     * normal API call, with the user's own session and permissions.
     */
    run: (action: Action, idempotencyKey: string) =>
      client.request(action.request.method, action.request.path, {
        body: action.request.body,
        ...(action.request.idempotent ? { idempotencyKey } : {}),
      }),
  };
}
export type AssistantApi = ReturnType<typeof assistantApi>;
