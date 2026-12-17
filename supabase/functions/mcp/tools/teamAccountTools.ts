import type { TeamMemberProfile } from '../_shared/types.ts';
import type { McpToolDefinition } from '../types.ts';

const ROLE_DB_VALUES: Record<string, string> = {
  Admin: 'admin',
  'Account Manager': 'account_manager',
  Developer: 'developer',
  'Ads Manager': 'ads_manager',
};

function makeTemporaryPassword(): string {
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%*-_';
  const all = lower + upper + digits + symbols;
  const pick = (max: number) => {
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    return bytes[0] % max;
  };
  const chars = [
    lower[pick(lower.length)],
    upper[pick(upper.length)],
    digits[pick(digits.length)],
    symbols[pick(symbols.length)],
  ];
  const random = new Uint8Array(28);
  crypto.getRandomValues(random);
  for (const byte of random) chars.push(all[byte % all.length]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function normalizeTeamRole(rawRole: unknown): string {
  const role = String(rawRole || '').trim();
  if (!ROLE_DB_VALUES[role]) throw new Error('Team member role is not supported for Supabase login provisioning.');
  return role;
}

function databaseRole(role: string): string {
  return ROLE_DB_VALUES[role];
}

export const teamAccountTools: McpToolDefinition[] = [
  {
    name: 'prepare_create_team_member_login',
    title: 'Prepare Supabase Login for Team Member',
    description: 'Admin-only. Previews creation of a real Supabase Auth login for an existing team directory record. No email is sent. The confirmation step returns a temporary password once.',
    moduleId: 'team-members',
    actionType: 'prepare',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        memberId: { type: 'string', minLength: 1, maxLength: 128 },
      },
      required: ['memberId'],
      additionalProperties: false,
    },
    handler: async (args, { actor, store, confirmationService }) => {
      const members = await store.listCollection('teamMembers') as TeamMemberProfile[];
      const member = members.find((item) => item.id === args.memberId);
      if (!member) throw new Error('Team member not found: ' + args.memberId);
      if (member.status === 'Deactivated' || member.deactivatedAt) {
        throw new Error('A deactivated team member cannot be given a login. Reactivate the member first.');
      }
      if (member.authUserId) {
        throw new Error('This team member already has a linked Supabase Auth account.');
      }
      const email = String(member.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('The team member needs a valid email address before a login can be created.');
      }
      const role = normalizeTeamRole(member.role);
      return confirmationService.prepare({
        actor,
        confirmToolName: 'confirm_create_team_member_login',
        payload: { memberId: member.id, email, role },
        previewSummary: {
          memberId: member.id,
          name: member.name,
          email,
          role,
          status: member.status,
          action: 'Create a Supabase Auth user, link the team member profile, and return a one-time temporary password. No email will be sent.',
        },
      });
    },
  },
  {
    name: 'confirm_create_team_member_login',
    title: 'Confirm Supabase Login for Team Member',
    description: 'Admin-only, confirmation required. Creates a real Supabase Auth user, links profiles and team_members.user_id, activates the account, and returns a temporary password once. No email is sent.',
    moduleId: 'team-members',
    actionType: 'confirm',
    requiresConfirmation: true,
    requiresAdmin: true,
    allowedRoles: ['Admin'],
    inputSchema: {
      type: 'object',
      properties: {
        confirmationToken: { type: 'string', minLength: 10 },
        memberId: { type: 'string', minLength: 1, maxLength: 128 },
        email: { type: 'string', minLength: 5, maxLength: 254 },
        role: { type: 'string', enum: ['Admin', 'Account Manager', 'Developer', 'Ads Manager'] },
      },
      required: ['confirmationToken', 'memberId', 'email', 'role'],
      additionalProperties: false,
    },
    handler: async (args, { actor, confirmationService, authAdminClient }) => {
      if (actor.role !== 'Admin') throw new Error('Only Admin users may provision team member logins.');
      if (!authAdminClient) {
        throw new Error('Supabase Auth provisioning is unavailable: server-side service-role access is not configured.');
      }

      const payload = {
        memberId: String(args.memberId),
        email: String(args.email).trim().toLowerCase(),
        role: normalizeTeamRole(args.role),
      };
      const confirmation = await confirmationService.consume({
        actor,
        confirmToolName: 'confirm_create_team_member_login',
        confirmationToken: String(args.confirmationToken),
        payload,
      });

      const memberResult = await authAdminClient
        .from('team_members')
        .select('id,user_id,name,email,job_title,status,weekly_capacity_hours,start_date,permissions,invited_at,deactivated_at')
        .eq('id', payload.memberId)
        .maybeSingle();
      if (memberResult.error) throw new Error('Could not load the team member: ' + memberResult.error.message);
      const member = memberResult.data;
      if (!member) throw new Error('Team member not found: ' + payload.memberId);
      if (member.status === 'deactivated' || member.deactivated_at) {
        throw new Error('This team member was deactivated after the preview. Reactivate the member before creating a login.');
      }
      if (member.user_id) throw new Error('This team member already has a linked Supabase Auth account.');

      const email = String(member.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('The team member email is no longer valid.');
      }
      const role = normalizeTeamRole(member.job_title || 'Account Manager');
      if (email !== payload.email || role !== payload.role) {
        throw new Error('The team member email or role changed after the preview. Prepare the login again to review the updated details.');
      }
      const temporaryPassword = makeTemporaryPassword();
      const now = new Date().toISOString();

      const { data: created, error: createError } = await authAdminClient.auth.admin.createUser({
        email,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: {
          display_name: member.name,
          team_member_id: member.id,
          team_role: role,
        },
      });
      if (createError || !created?.user) {
        throw new Error('Supabase Auth user creation failed: ' + (createError?.message || 'No user was returned.'));
      }

      const userId = created.user.id;
      const profile = {
        id: userId,
        role: databaseRole(role),
        display_name: member.name,
        email,
        is_active: true,
        target_entity_id: member.id,
        client_id: null,
        partner_id: null,
        permissions: member.permissions || {},
        updated_at: now,
      };

      const { error: profileError } = await authAdminClient
        .from('profiles')
        .upsert(profile, { onConflict: 'id' });
      if (profileError) {
        await authAdminClient.auth.admin.deleteUser(userId);
        throw new Error('Profile linking failed; the new Auth user was rolled back: ' + profileError.message);
      }

      const { data: linked, error: linkError } = await authAdminClient
        .from('team_members')
        .update({
          user_id: userId,
          status: 'active',
          job_title: role,
          invited_at: member.invited_at || now,
          deactivated_at: null,
          updated_at: now,
        })
        .eq('id', member.id)
        .is('user_id', null)
        .select('id,user_id')
        .maybeSingle();

      if (linkError || !linked) {
        await authAdminClient.from('profiles').delete().eq('id', userId);
        await authAdminClient.auth.admin.deleteUser(userId);
        throw new Error('Team member linking failed; the new Auth user and profile were rolled back: ' + (linkError?.message || 'The team member already has a linked account.'));
      }

      return {
        confirmationId: confirmation.id,
        success: true,
        memberId: member.id,
        userId,
        name: member.name,
        email,
        role,
        status: 'Active',
        temporaryPassword,
        passwordDelivery: 'Returned once to the authenticated Admin caller. No email was sent; share the password securely with the team member.',
      };
    },
  },
];
