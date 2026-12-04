import type { AuditLogInput, McpActor, McpBackendStore, ToolActionType } from './types.ts';

const SENSITIVE_KEY_PATTERN =
  /^(token|accessToken|refreshToken|revealToken|confirmationToken|password|passwordHashHex|saltHex|secret|authorization|service_role|serviceRole|apiKey|credential|credentials|rawJson)$/i;

export function sanitizeAuditValue(value: any, depth = 0): any {
  if (depth > 5) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ')) return '[REDACTED_BEARER]';
    return value.length > 240 ? `${value.slice(0, 240)}...` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return {
      count: value.length,
      sample: value.slice(0, 5).map((item) => sanitizeAuditValue(item, depth + 1)),
    };
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k) || k.toLowerCase().includes('password') || k.toLowerCase().includes('secret')) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeAuditValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export async function writeMcpAuditEntry(
  store: McpBackendStore,
  params: {
    actor?: McpActor | null;
    toolName: string;
    actionType: ToolActionType | 'system';
    resourceType?: string;
    resourceId?: string;
    status: AuditLogInput['status'];
    args?: Record<string, any>;
    result?: any;
    confirmationId?: string;
    idempotencyKey?: string;
    errorMessage?: string;
  }
): Promise<void> {
  try {
    await store.insertAuditLog({
      actorUserId: params.actor?.userId,
      actorEmail: params.actor?.email,
      actorRole: params.actor?.role,
      oauthClientId: params.actor?.oauthClientId || null,
      toolName: params.toolName,
      actionType: params.actionType,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      status: params.status,
      requestSummary: sanitizeAuditValue(params.args || {}),
      resultSummary: sanitizeAuditValue(params.result || {}),
      confirmationId: params.confirmationId,
      idempotencyKey: params.idempotencyKey,
      errorMessage: params.errorMessage ? String(params.errorMessage).slice(0, 500) : undefined,
    });
  } catch (err) {
    console.warn('Failed to persist MCP audit log:', err);
  }
}
