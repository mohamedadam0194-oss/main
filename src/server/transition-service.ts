import { z } from 'zod';
import { COMMANDS, REASON_REQUIRED, ERROR_CODES, type Command, type TransitionErrorKind } from '@/domain/transitions';

/** Server-boundary wrapper: validates input, calls the single authoritative DB function, maps SQLSTATE to typed errors.
 *  The actor id MUST come from the verified server session (never from client input). */
export const transitionInputSchema = z.object({
  orderId: z.string().uuid(),
  command: z.enum(COMMANDS),
  idempotencyKey: z.string().min(8).max(200),
  expectedVersion: z.number().int().positive().optional(),
  effectiveAt: z.string().datetime({ offset: true }).optional(),
  reason: z.string().trim().max(2000).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
}).superRefine((v, ctx) => {
  if ((REASON_REQUIRED as readonly string[]).includes(v.command) && !(v.reason && v.reason.length > 0)) {
    ctx.addIssue({ code: 'custom', path: ['reason'], message: `a reason is required for ${v.command}` });
  }
});
export type TransitionInput = z.input<typeof transitionInputSchema>;

export interface TransitionResult {
  order_id: string; command: Command; order_status: string; warehouse_status: string | null; delivery_status: string;
  delivery_confirmation_status: string; payment_status: string; row_version: number; event_id: string; extra_event_ids: string[]; replayed: boolean;
}
export class TransitionError extends Error {
  constructor(public kind: TransitionErrorKind | 'unexpected', message: string, public status: number) { super(message); }
}
const HTTP: Record<TransitionErrorKind, number> = { invalid_transition: 409, stale_version: 409, forbidden: 403, validation: 422, idempotency_conflict: 409 };

export interface RpcClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> }

export async function transitionOrder(client: RpcClient, actorId: string, raw: TransitionInput): Promise<TransitionResult> {
  const parsed = transitionInputSchema.safeParse(raw);
  if (!parsed.success) throw new TransitionError('validation', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 422);
  const i = parsed.data;
  const { data, error } = await client.rpc('transition_order', {
    p_order_id: i.orderId, p_command: i.command, p_actor_id: actorId, p_idempotency_key: i.idempotencyKey,
    p_expected_version: i.expectedVersion ?? null, p_effective_at: i.effectiveAt ?? null, p_reason: i.reason ?? null, p_payload: i.payload,
  });
  if (error) {
    const kind = ERROR_CODES[(error.code ?? '') as keyof typeof ERROR_CODES];
    if (!kind) throw new TransitionError('unexpected', 'The change could not be saved. Nothing was modified.', 500);   // never leak DB internals
    throw new TransitionError(kind, error.message, HTTP[kind]);
  }
  return data as TransitionResult;
}
