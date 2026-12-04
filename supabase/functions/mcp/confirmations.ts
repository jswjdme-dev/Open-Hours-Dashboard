import type {
  ConfirmationRecord,
  ConfirmationService,
  McpActor,
  McpBackendStore,
} from './types.ts';

export function canonicalJsonValue(val: any): any {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map(canonicalJsonValue);
  if (typeof val === 'object') {
    const sorted: Record<string, any> = {};
    for (const k of Object.keys(val).sort()) {
      if (val[k] !== undefined) {
        sorted[k] = canonicalJsonValue(val[k]);
      }
    }
    return sorted;
  }
  return val;
}

export function canonicalJsonStringify(val: any): string {
  return JSON.stringify(canonicalJsonValue(val));
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSecureToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `oh_cfm_${hex}`;
}

export function createConfirmationService(store: McpBackendStore): ConfirmationService {
  return {
    async prepare({ actor, confirmToolName, payload, previewSummary, ttlSeconds = 600 }) {
      const confirmationToken = generateSecureToken();
      const tokenHash = await sha256Hex(confirmationToken);
      const payloadHash = await sha256Hex(
        canonicalJsonStringify({
          actorUserId: actor.userId,
          confirmToolName,
          payload,
        })
      );
      const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

      const record = await store.insertConfirmation({
        tokenHash,
        actorUserId: actor.userId,
        actorRole: actor.role,
        toolName: confirmToolName,
        payloadHash,
        previewSummary,
        expiresAt,
        consumedAt: null,
      });

      return {
        confirmationToken,
        confirmationId: record.id,
        expiresAt,
        payloadHash,
        confirmToolName,
        previewSummary,
      };
    },

    async consume({ actor, confirmToolName, confirmationToken, payload }): Promise<ConfirmationRecord> {
      if (!confirmationToken || typeof confirmationToken !== 'string') {
        const err = new Error('confirmationToken is required.') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }

      const tokenHash = await sha256Hex(confirmationToken.trim());
      const payloadHash = await sha256Hex(
        canonicalJsonStringify({
          actorUserId: actor.userId,
          confirmToolName,
          payload,
        })
      );

      return await store.consumeConfirmation({
        tokenHash,
        actorUserId: actor.userId,
        toolName: confirmToolName,
        payloadHash,
      });
    },
  };
}
