import type { McpActor, McpBackendStore } from './types.ts';
import { sha256Hex, canonicalJsonStringify } from './confirmations.ts';

export async function runWithIdempotency<T>(
  store: McpBackendStore,
  actor: McpActor,
  toolName: string,
  idempotencyKey: string | undefined,
  payload: Record<string, any>,
  fn: () => Promise<T>
): Promise<{ result: T; replayed: boolean }> {
  const trimmedKey = idempotencyKey?.trim();
  if (!trimmedKey) {
    const result = await fn();
    return { result, replayed: false };
  }

  const requestHash = await sha256Hex(canonicalJsonStringify({ toolName, payload }));
  const existing = await store.getIdempotency(actor.userId, toolName, trimmedKey);

  if (existing) {
    if (existing.requestHash !== requestHash) {
      const err = new Error(
        `Idempotency-Key "${trimmedKey}" was already used with a different request payload.`
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }
    return {
      result: existing.responseJson as T,
      replayed: true,
    };
  }

  const result = await fn();
  await store.saveIdempotency({
    actorUserId: actor.userId,
    toolName,
    idempotencyKey: trimmedKey,
    requestHash,
    responseJson: result,
  });

  return { result, replayed: false };
}
