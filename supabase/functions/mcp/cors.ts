// CORS helper for Streamable HTTP MCP endpoint & RFC 9728 OAuth discovery

const DEFAULT_ALLOWED_ORIGINS = [
  'https://open-hours-dashboard.onrender.com',
  'https://chatgpt.com',
  'https://chat.openai.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

export function resolveAllowedOrigins(envAllowedOrigins?: string): string[] {
  const configured = (envAllowedOrigins || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]));
}

export function buildCorsHeaders(
  req: Request,
  options: { isPublicMetadata?: boolean; allowedOriginsEnv?: string } = {}
): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowedOrigins = resolveAllowedOrigins(options.allowedOriginsEnv);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Idempotency-Key',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
    Vary: 'Origin',
  };

  if (options.isPublicMetadata) {
    headers['Access-Control-Allow-Origin'] = '*';
    return headers;
  }

  if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  } else if (!origin) {
    // Server-to-server callers (like OpenAI / ChatGPT MCP backend) do not send an Origin header
    headers['Access-Control-Allow-Origin'] = allowedOrigins[0];
  } else {
    headers['Access-Control-Allow-Origin'] = allowedOrigins[0];
  }

  return headers;
}

export function isOriginAllowed(req: Request, allowedOriginsEnv?: string): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const allowedOrigins = resolveAllowedOrigins(allowedOriginsEnv);
  return allowedOrigins.includes(origin);
}
