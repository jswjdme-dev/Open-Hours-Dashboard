import type { McpActor, McpBackendStore } from './types.ts';
import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from './cors.ts';
import { withOAuthProtectedResource } from './oauthMetadata.ts';
import { withSupabase } from './auth.ts';
import { PermissionError, assertToolAuthorized } from './permissions.ts';
import { SchemaValidationError, validateToolInput } from './schemaValidator.ts';
import { createConfirmationService } from './confirmations.ts';
import { runWithIdempotency } from './idempotency.ts';
import { writeMcpAuditEntry } from './audit.ts';
import { createSupabaseMcpStore } from './store.ts';
import { ALL_MCP_TOOLS, MCP_TOOL_MAP } from './tools/index.ts';
import {
  listResourceTemplatesForActor,
  listResourcesForActor,
  readResourceForActor,
} from './resources.ts';

export interface McpAppConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey?: string;
  publicResourceUrl?: string;
  allowedOriginsEnv?: string;
  customVerifier?: (token: string, req: Request) => Promise<McpActor | null>;
  storeFactory?: (actor: McpActor, userClient: any) => McpBackendStore;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

function jsonRpcResult(id: string | number | null | undefined, result: any, cors: Record<string, string>, sessionId?: string): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    ...cors,
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: id ?? null,
      result,
    }),
    { status: 200, headers }
  );
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  cors: Record<string, string>,
  httpStatus = 200,
  data?: any
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: id ?? null,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    }),
    {
      status: httpStatus,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...cors,
      },
    }
  );
}

async function handleJsonRpcMessage(
  msg: JsonRpcRequest,
  req: Request,
  actor: McpActor,
  store: McpBackendStore,
  cors: Record<string, string>,
  authAdminClient: any
): Promise<Response> {
  const { id, method, params } = msg;

  // Notification without request id
  if (id === undefined && (method === 'notifications/initialized' || method?.startsWith('notifications/'))) {
    return new Response(null, { status: 202, headers: cors });
  }

  if (!method || typeof method !== 'string') {
    return jsonRpcError(id, -32600, 'Invalid JSON-RPC request: missing method.', cors, 400);
  }

  if (method === 'initialize') {
    const sessionId =
      req.headers.get('mcp-session-id') ||
      `oh_sess_${crypto.randomUUID()}`;
    return jsonRpcResult(
      id,
      {
        protocolVersion: '2025-03-26',
        capabilities: {
          tools: { listChanged: true },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: {
          name: 'open-hours-console-mcp',
          version: '1.0.0',
        },
        instructions:
          'Authenticated Open Hours Dashboard operator server. Respects user RBAC, confirmation challenges (prepare_* -> confirm_*), and suppression/privacy rules.',
      },
      cors,
      sessionId
    );
  }

  if (method === 'ping' || method === 'notifications/initialized') {
    return jsonRpcResult(id, {}, cors);
  }

  if (method === 'tools/list') {
    const visibleTools = ALL_MCP_TOOLS.filter((tool) => {
      try {
        assertToolAuthorized(actor, tool);
        return true;
      } catch {
        return false;
      }
    }).map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: {
        readOnlyHint: tool.actionType === 'read',
        destructiveHint: tool.actionType === 'confirm',
        idempotentHint: tool.actionType === 'read',
        openWorldHint: false,
      },
    }));

    return jsonRpcResult(id, { tools: visibleTools }, cors);
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const rawArgs = params?.arguments ?? {};
    const idempotencyKey =
      req.headers.get('idempotency-key') ||
      req.headers.get('Idempotency-Key') ||
      params?._meta?.idempotencyKey;

    if (!toolName || typeof toolName !== 'string') {
      return jsonRpcError(id, -32602, 'Tool name is required.', cors);
    }

    const tool = MCP_TOOL_MAP.get(toolName);
    if (!tool) {
      await writeMcpAuditEntry(store, {
        actor,
        toolName,
        actionType: 'system',
        status: 'error',
        args: rawArgs,
        errorMessage: `Unknown tool "${toolName}"`,
      });
      return jsonRpcError(id, -32601, `Unknown MCP tool "${toolName}".`, cors);
    }

    try {
      assertToolAuthorized(actor, tool);
    } catch (err: any) {
      await writeMcpAuditEntry(store, {
        actor,
        toolName: tool.name,
        actionType: tool.actionType,
        resourceType: tool.moduleId,
        status: 'denied',
        args: rawArgs,
        errorMessage: err.message,
      });
      return jsonRpcResult(
        id,
        {
          isError: true,
          content: [{ type: 'text', text: err.message || 'Permission denied.' }],
        },
        cors
      );
    }

    let validatedArgs: Record<string, any>;
    try {
      validatedArgs = validateToolInput(tool.inputSchema, rawArgs);
    } catch (err: any) {
      const msgText = err instanceof SchemaValidationError ? err.message : 'Validation failed';
      await writeMcpAuditEntry(store, {
        actor,
        toolName: tool.name,
        actionType: tool.actionType,
        resourceType: tool.moduleId,
        status: 'validation_error',
        args: rawArgs,
        errorMessage: msgText,
      });
      return jsonRpcResult(
        id,
        {
          isError: true,
          content: [{ type: 'text', text: msgText }],
        },
        cors
      );
    }

    const confirmationService = createConfirmationService(store);
    try {
      const { result, replayed } =
        (tool.actionType === 'write' || tool.actionType === 'confirm') && !['create_portal_login', 'confirm_create_team_member_login'].includes(tool.name)
          ? await runWithIdempotency(
              store,
              actor,
              tool.name,
              idempotencyKey,
              validatedArgs,
              () =>
                tool.handler(validatedArgs, {
                  actor,
                  store,
                  idempotencyKey,
                  confirmationService,
                  authAdminClient: ['create_portal_login', 'confirm_create_team_member_login'].includes(tool.name) && actor.role === 'Admin' ? authAdminClient : null,
                })
            )
          : {
              result: await tool.handler(validatedArgs, {
                actor,
                store,
                idempotencyKey,
                confirmationService,
                authAdminClient: ['create_portal_login', 'confirm_create_team_member_login'].includes(tool.name) && actor.role === 'Admin' ? authAdminClient : null,
              }),
              replayed: false,
            };

      // MCP structuredContent must be an object. A number of read tools
      // naturally return arrays; some MCP clients reject a top-level array as
      // a malformed tool result even though the handler executed successfully.
      // Normalize every array result to a consistent list envelope.
      const normalizedResult = Array.isArray(result)
        ? { items: result, total: result.length }
        : result;

      await writeMcpAuditEntry(store, {
        actor,
        toolName: tool.name,
        actionType: tool.actionType,
        resourceType: tool.moduleId,
        resourceId:
          validatedArgs.leadId ||
          validatedArgs.clientId ||
          validatedArgs.partnerId ||
          validatedArgs.projectId ||
          validatedArgs.invoiceId ||
          validatedArgs.paymentId,
        status: 'success',
        args: validatedArgs,
        result: { ...((typeof normalizedResult === 'object' && normalizedResult) || {}), idempotencyReplayed: replayed },
        confirmationId: result?.confirmationId,
        idempotencyKey,
      });

      const payload = replayed
        ? { ...((typeof normalizedResult === 'object' && normalizedResult) || { value: normalizedResult }), _idempotencyReplayed: true }
        : normalizedResult;
      return jsonRpcResult(
        id,
        {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          structuredContent: payload,
        },
        cors
      );
    } catch (err: any) {
      const status = err instanceof PermissionError ? 'denied' : 'error';
      await writeMcpAuditEntry(store, {
        actor,
        toolName: tool.name,
        actionType: tool.actionType,
        resourceType: tool.moduleId,
        status,
        args: validatedArgs,
        idempotencyKey,
        errorMessage: err?.message || 'Tool execution failed',
      });
      return jsonRpcResult(
        id,
        {
          isError: true,
          content: [{ type: 'text', text: err?.message || 'Tool execution failed.' }],
        },
        cors
      );
    }
  }

  if (method === 'resources/list') {
    return jsonRpcResult(id, { resources: listResourcesForActor(actor) }, cors);
  }

  if (method === 'resources/templates/list') {
    return jsonRpcResult(id, { resourceTemplates: listResourceTemplatesForActor(actor) }, cors);
  }

  if (method === 'resources/read') {
    const uri = params?.uri;
    if (!uri || typeof uri !== 'string') {
      return jsonRpcError(id, -32602, 'Resource URI is required.', cors);
    }
    try {
      const readRes = await readResourceForActor(uri, actor, store);
      await writeMcpAuditEntry(store, {
        actor,
        toolName: 'resources/read',
        actionType: 'read',
        resourceType: 'resource',
        resourceId: uri,
        status: 'success',
        args: { uri },
        result: { count: readRes.contents.length },
      });
      return jsonRpcResult(id, readRes, cors);
    } catch (err: any) {
      await writeMcpAuditEntry(store, {
        actor,
        toolName: 'resources/read',
        actionType: 'read',
        resourceType: 'resource',
        resourceId: uri,
        status: err instanceof PermissionError ? 'denied' : 'error',
        args: { uri },
        errorMessage: err?.message,
      });
      return jsonRpcError(
        id,
        err instanceof PermissionError ? -32003 : -32002,
        err?.message || 'Failed to read resource.',
        cors
      );
    }
  }

  return jsonRpcError(id, -32601, `Unsupported MCP method "${method}".`, cors);
}

/**
 * Builds the complete Streamable HTTP MCP Fetch handler wrapped with
 * RFC 9728 OAuth 2.1 metadata discovery and user-scoped Supabase Auth.
 */
export function createMcpFetchHandler(config: McpAppConfig): (req: Request) => Promise<Response> {
  // The service-role client stays inside the Edge Function runtime and is only exposed to Admin-only tools.
  const authAdminClient = config.supabaseServiceRoleKey
    ? createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    : null;

  const authedHandler = withSupabase(
    {
      auth: 'user',
      supabaseUrl: config.supabaseUrl,
      supabaseAnonKey: config.supabaseAnonKey,
      allowedOriginsEnv: config.allowedOriginsEnv,
      customVerifier: config.customVerifier,
    },
    async (req, authCtx) => {
      const cors = buildCorsHeaders(req, { allowedOriginsEnv: config.allowedOriginsEnv });
      const store = config.storeFactory
        ? config.storeFactory(authCtx.actor, authCtx.userClient)
        : createSupabaseMcpStore(authCtx.userClient!, authCtx.actor);

      if (req.method === 'DELETE') {
        return new Response(null, { status: 204, headers: cors });
      }

      if (req.method === 'GET') {
        // Streamable HTTP SSE stream notification endpoint (authenticated)
        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            const notification = {
              jsonrpc: '2.0',
              method: 'notifications/tools/list_changed',
            };
            controller.enqueue(encoder.encode(': Open Hours MCP Streamable HTTP connected\n\n'));
            // Emit a manifest refresh hint on each authenticated event-stream connection.
            // This lets clients re-fetch tools/list after an Edge Function deployment.
            controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(notification)}\n\n`));
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            ...cors,
          },
        });
      }

      if (req.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405, headers: cors });
      }

      let body: any;
      try {
        body = await req.json();
      } catch {
        return jsonRpcError(null, -32700, 'Parse error: expected valid JSON.', cors, 400);
      }

      if (Array.isArray(body)) {
        const responses = await Promise.all(
          body.map((item) => handleJsonRpcMessage(item, req, authCtx.actor, store, cors, authAdminClient))
        );
        const payloads = await Promise.all(
          responses
            .filter((r) => r.status !== 202)
            .map((r) => r.json())
        );
        return new Response(JSON.stringify(payloads), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...cors,
          },
        });
      }

      return await handleJsonRpcMessage(body, req, authCtx.actor, store, cors, authAdminClient);
    }
  );

  return withOAuthProtectedResource(
    {
      supabaseUrl: config.supabaseUrl,
      publicResourceUrl: config.publicResourceUrl,
    },
    async (req: Request): Promise<Response> => {
      if (req.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: buildCorsHeaders(req, { allowedOriginsEnv: config.allowedOriginsEnv }),
        });
      }
      return await authedHandler(req);
    }
  );
}
