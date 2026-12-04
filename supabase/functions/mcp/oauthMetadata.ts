import { buildCorsHeaders } from './cors.ts';

export interface OAuthProtectedResourceConfig {
  supabaseUrl: string;
  publicResourceUrl?: string;
  documentationUrl?: string;
}

export function getPublicOrigin(req: Request, config?: OAuthProtectedResourceConfig): string {
  if (config?.publicResourceUrl) {
    return config.publicResourceUrl.replace(/\/+$/, '');
  }
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto') || url.protocol.replace(':', '') || 'https';
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host;
  return `${proto}://${host}`;
}

export function getResourceMetadataUrl(req: Request, config?: OAuthProtectedResourceConfig): string {
  const origin = getPublicOrigin(req, config);
  // Standard Supabase Edge Function path preserves /functions/v1/mcp if hosted there
  const url = new URL(req.url);
  if (url.pathname.includes('/functions/v1/mcp')) {
    return `${origin}/functions/v1/mcp/.well-known/oauth-protected-resource`;
  }
  return `${origin}/.well-known/oauth-protected-resource`;
}

export function getMcpResourceEndpoint(req: Request, config?: OAuthProtectedResourceConfig): string {
  const origin = getPublicOrigin(req, config);
  const url = new URL(req.url);
  if (url.pathname.includes('/functions/v1/mcp')) {
    return `${origin}/functions/v1/mcp`;
  }
  return `${origin}/mcp`;
}

export function isOAuthMetadataRequest(pathname: string): boolean {
  return (
    pathname.endsWith('/.well-known/oauth-protected-resource') ||
    pathname.endsWith('/.well-known/oauth-protected-resource/mcp') ||
    pathname.endsWith('/.well-known/oauth-protected-resource/functions/v1/mcp')
  );
}

/**
 * RFC 9728 OAuth 2.1 Protected Resource Metadata handler + Bearer challenge wrapper.
 */
export function withOAuthProtectedResource(
  config: OAuthProtectedResourceConfig,
  handler: (req: Request) => Promise<Response>
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);

    if (req.method === 'GET' && isOAuthMetadataRequest(url.pathname)) {
      const authServerBase = `${config.supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
      const body = {
        resource: getMcpResourceEndpoint(req, config),
        authorization_servers: [authServerBase],
        bearer_methods_supported: ['header'],
        scopes_supported: ['openid', 'profile', 'email', 'mcp:read', 'mcp:write', 'mcp:admin'],
        resource_name: 'Open Hours Console MCP',
        resource_documentation: config.documentationUrl || 'https://open-hours-dashboard.onrender.com/',
      };

      return new Response(JSON.stringify(body, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          ...buildCorsHeaders(req, { isPublicMetadata: true }),
        },
      });
    }

    const response = await handler(req);

    if (response.status === 401 && !response.headers.get('WWW-Authenticate')) {
      const headers = new Headers(response.headers);
      const metaUrl = getResourceMetadataUrl(req, config);
      headers.set('WWW-Authenticate', `Bearer realm="Open Hours MCP", resource_metadata="${metaUrl}"`);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    return response;
  };
}
