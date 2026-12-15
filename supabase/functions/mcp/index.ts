// Supabase Edge Function Entrypoint — Open Hours Console MCP Server
// Deploy with: supabase functions deploy mcp --no-verify-jwt
import { createMcpFetchHandler } from './mcpServer.ts';

const denoEnv = (globalThis as any).Deno?.env;

const handler = createMcpFetchHandler({
  supabaseUrl: denoEnv?.get('SUPABASE_URL') || '',
  supabaseServiceRoleKey: denoEnv?.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  supabaseAnonKey: denoEnv?.get('SUPABASE_ANON_KEY') || '',
  publicResourceUrl: denoEnv?.get('MCP_PUBLIC_ORIGIN') || 'https://nqmnydrsjwwwhiuteuzh.supabase.co',
  allowedOriginsEnv: denoEnv?.get('ALLOWED_ORIGINS') || undefined,
});

(globalThis as any).Deno?.serve(handler);
