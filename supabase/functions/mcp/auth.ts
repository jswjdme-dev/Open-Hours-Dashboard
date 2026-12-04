import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Role, MemberPermissions } from '../../../src/types/index.ts';
import type { McpActor } from './types.ts';
import { normalizeMcpRole } from './permissions.ts';
import { buildCorsHeaders } from './cors.ts';

export interface SupabaseAuthConfig {
  auth: 'user';
  supabaseUrl: string;
  supabaseAnonKey: string;
  allowedOriginsEnv?: string;
  customVerifier?: (token: string, req: Request) => Promise<McpActor | null>;
}

export interface VerifiedAuthContext {
  actor: McpActor;
  userClient: SupabaseClient | null;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  if (typeof atob === 'function') {
    return atob(padded);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

function extractJwtClaimsPostVerification(token: string): {
  oauthClientId: string | null;
  scopes: string[];
} {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { oauthClientId: null, scopes: [] };
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    const oauthClientId =
      typeof payload.client_id === 'string'
        ? payload.client_id
        : typeof payload.azp === 'string'
          ? payload.azp
          : null;
    let scopes: string[] = [];
    if (typeof payload.scope === 'string') {
      scopes = payload.scope.split(/\s+/).filter(Boolean);
    } else if (Array.isArray(payload.scp)) {
      scopes = payload.scp.map((s: any) => String(s)).filter(Boolean);
    }
    return { oauthClientId, scopes };
  } catch {
    return { oauthClientId: null, scopes: [] };
  }
}

export function createUserScopedSupabaseClient(
  supabaseUrl: string,
  supabaseAnonKey: string,
  accessToken: string
): SupabaseClient {
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function unauthorizedResponse(req: Request, message: string, allowedOriginsEnv?: string): Response {
  return new Response(
    JSON.stringify({
      error: 'unauthorized',
      message,
    }),
    {
      status: 401,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...buildCorsHeaders(req, { allowedOriginsEnv }),
      },
    }
  );
}

function forbiddenResponse(req: Request, message: string, allowedOriginsEnv?: string): Response {
  return new Response(
    JSON.stringify({
      error: 'forbidden',
      message,
    }),
    {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...buildCorsHeaders(req, { allowedOriginsEnv }),
      },
    }
  );
}

/**
 * Authenticates incoming requests with user-scoped Supabase Auth + OAuth 2.1 tokens.
 * Never uses service_role keys; enforces RLS through the caller's Bearer JWT.
 */
export function withSupabase(
  config: SupabaseAuthConfig,
  handler: (req: Request, authCtx: VerifiedAuthContext) => Promise<Response>
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const token = extractBearerToken(req);
    if (!token) {
      return unauthorizedResponse(req, 'Missing Authorization Bearer token.', config.allowedOriginsEnv);
    }

    if (config.customVerifier) {
      try {
        const verified = await config.customVerifier(token, req);
        if (!verified) {
          return unauthorizedResponse(req, 'Invalid, expired, or revoked Bearer token.', config.allowedOriginsEnv);
        }
        if (!verified.isActive) {
          return forbiddenResponse(req, 'User profile is inactive or deactivated.', config.allowedOriginsEnv);
        }
        return await handler(req, { actor: verified, userClient: null });
      } catch (err: any) {
        if (err?.statusCode === 403) {
          return forbiddenResponse(req, err.message || 'Forbidden', config.allowedOriginsEnv);
        }
        return unauthorizedResponse(req, err?.message || 'Unauthorized', config.allowedOriginsEnv);
      }
    }

    if (!config.supabaseUrl || !config.supabaseAnonKey) {
      return new Response(
        JSON.stringify({
          error: 'server_misconfigured',
          message: 'Supabase URL or anon key is missing from Edge Function environment.',
        }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...buildCorsHeaders(req, { allowedOriginsEnv: config.allowedOriginsEnv }),
          },
        }
      );
    }

    const userClient = createUserScopedSupabaseClient(config.supabaseUrl, config.supabaseAnonKey, token);
    const { data: userData, error: userErr } = await userClient.auth.getUser(token);
    if (userErr || !userData?.user) {
      return unauthorizedResponse(req, 'Invalid, expired, or revoked access token.', config.allowedOriginsEnv);
    }

    const user = userData.user;
    const { oauthClientId, scopes } = extractJwtClaimsPostVerification(token);

    // Fetch active profile & resolved permissions via user-scoped RPC / fallback
    let profileRow: any = null;
    const rpcRes = await userClient.rpc('get_my_mcp_profile');
    if (!rpcRes.error && rpcRes.data) {
      profileRow = rpcRes.data;
    } else {
      const fallback = await userClient
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      if (fallback.error || !fallback.data) {
        return forbiddenResponse(req, 'No active profile row exists for this account.', config.allowedOriginsEnv);
      }
      profileRow = fallback.data;
    }

    if (!profileRow || profileRow.is_active === false) {
      return forbiddenResponse(req, 'Account profile is deactivated.', config.allowedOriginsEnv);
    }

    // Fail closed if OAuth client access was explicitly revoked by admin
    if (oauthClientId) {
      const appCheck = await userClient
        .from('mcp_connected_apps')
        .select('id, status')
        .eq('user_id', user.id)
        .eq('client_id', oauthClientId)
        .maybeSingle();

      if (appCheck.data && appCheck.data.status === 'revoked') {
        return unauthorizedResponse(
          req,
          'This connected OAuth application was revoked by an administrator.',
          config.allowedOriginsEnv
        );
      }

      // Record or refresh active connected app metadata (best-effort)
      await userClient
        .from('mcp_connected_apps')
        .upsert(
          {
            user_id: user.id,
            client_id: oauthClientId,
            client_name: oauthClientId === 'chatgpt' ? 'ChatGPT Connector' : `OAuth Client (${oauthClientId})`,
            scopes,
            status: 'active',
            last_used_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,client_id' }
        );
    }

    const role: Role = normalizeMcpRole(profileRow.role);
    const permissions: MemberPermissions | null =
      profileRow.permissions && typeof profileRow.permissions === 'object' && Object.keys(profileRow.permissions).length > 0
        ? (profileRow.permissions as MemberPermissions)
        : null;

    const actor: McpActor = {
      userId: user.id,
      email: profileRow.email || user.email || '',
      displayName: profileRow.display_name || profileRow.full_name || user.email || 'User',
      role,
      isActive: profileRow.is_active !== false,
      clientId: profileRow.client_id || (role === 'Client' ? profileRow.target_entity_id || null : null),
      partnerId: profileRow.partner_id || (role === 'Partner' ? profileRow.target_entity_id || null : null),
      oauthClientId,
      scopes,
      permissions,
      accessToken: token,
    };

    return await handler(req, { actor, userClient });
  };
}
