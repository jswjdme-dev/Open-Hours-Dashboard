import type { Client, Partner } from '../_shared/types.ts';
import type { McpToolDefinition } from '../types.ts';

function randomIndex(max: number): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] % max;
}

function generateTemporaryPassword(): string {
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%*-_';
  const all = lower + upper + digits + symbols;
  const chars = [lower[randomIndex(lower.length)], upper[randomIndex(upper.length)], digits[randomIndex(digits.length)], symbols[randomIndex(symbols.length)]];
  const bytes = new Uint8Array(28);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) chars.push(all[byte % all.length]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export const portalAccountTools: McpToolDefinition[] = [{
  name: 'create_portal_login',
  title: 'Create Client or Partner Portal Login',
  description: 'Admin-only. Creates a Supabase Auth user with a temporary password and links an active Client or Partner profile to the selected dashboard entity. No email is sent; credentials are returned once to the Admin caller.',
  moduleId: 'settings',
  actionType: 'write',
  allowedRoles: ['Admin'],
  requiresAdmin: true,
  inputSchema: {
    type: 'object',
    properties: {
      role: { type: 'string', enum: ['Client', 'Partner'] },
      entityId: { type: 'string', minLength: 1, maxLength: 128 },
      email: { type: 'string', minLength: 5, maxLength: 254 },
      displayName: { type: 'string', minLength: 1, maxLength: 120 },
    },
    required: ['role', 'entityId', 'email', 'displayName'],
    additionalProperties: false,
  },
  handler: async (args, { actor, store, authAdminClient }) => {
    if (actor.role !== 'Admin') throw new Error('Only Admin users may provision portal logins.');
    if (!authAdminClient) throw new Error('Portal account provisioning is unavailable: server-side Supabase service-role access is not configured.');
    const role = args.role as 'Client' | 'Partner';
    const entityId = String(args.entityId).trim();
    const email = String(args.email).trim().toLowerCase();
    const displayName = String(args.displayName).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    let entity: Client | Partner | undefined;
    if (role === 'Client') {
      const clients = await store.listCollection('clients') as Client[];
      entity = clients.find((item) => item.id === entityId && !item.archivedAt);
    } else {
      const partners = await store.listCollection('partners') as Partner[];
      entity = partners.find((item) => item.id === entityId && !item.archivedAt);
    }
    if (!entity) throw new Error('Active ' + role.toLowerCase() + ' record not found: ' + entityId);
    const linkColumn = role === 'Client' ? 'client_id' : 'partner_id';
    const existingLink = await authAdminClient.from('profiles').select('id, email').eq(linkColumn, entityId).maybeSingle();
    if (existingLink.error) throw new Error('Could not check existing portal login: ' + existingLink.error.message);
    if (existingLink.data) throw new Error('This ' + role.toLowerCase() + ' record already has a linked portal login.');
    const temporaryPassword = generateTemporaryPassword();
    const { data: created, error: createError } = await authAdminClient.auth.admin.createUser({
      email, password: temporaryPassword, email_confirm: true,
      user_metadata: { display_name: displayName, portal_role: role.toLowerCase(), portal_entity_id: entityId },
    });
    if (createError || !created?.user) throw new Error('Supabase Auth user creation failed: ' + (createError?.message || 'No user returned.'));
    const profile = {
      id: created.user.id, role: role.toLowerCase(), display_name: displayName, email, is_active: true,
      target_entity_id: null, client_id: role === 'Client' ? entityId : null, partner_id: role === 'Partner' ? entityId : null,
      updated_at: new Date().toISOString(),
    };
    const { error: profileError } = await authAdminClient.from('profiles').upsert(profile, { onConflict: 'id' });
    if (profileError) {
      await authAdminClient.auth.admin.deleteUser(created.user.id);
      throw new Error('Profile linking failed; the new Auth user was rolled back: ' + profileError.message);
    }
    try {
      if (role === 'Client') {
        const client = entity as Client;
        await store.upsertRecord('clients', { ...client, portalUserEmail: email });
      } else {
        const partner = entity as Partner;
        const channels = (partner.contactChannels || []).filter((item: any) => item.type !== 'Email');
        await store.upsertRecord('partners', { ...partner, email, contactChannels: [...channels, { type: 'Email', value: email }] });
      }
    } catch (entityUpdateError: any) {
      await authAdminClient.from('profiles').delete().eq('id', created.user.id);
      await authAdminClient.auth.admin.deleteUser(created.user.id);
      throw new Error('Portal user creation was rolled back because the dashboard entity could not be updated: ' + (entityUpdateError?.message || String(entityUpdateError)));
    }
    return {
      success: true, userId: created.user.id, role, entityId,
      entityName: role === 'Client' ? (entity as Client).businessName : (entity as Partner).name,
      email, temporaryPassword, passwordDelivery: 'Returned once to the authenticated Admin caller; no email was sent.',
    };
  },
}];
