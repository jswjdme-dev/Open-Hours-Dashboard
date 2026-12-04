-- ============================================================================
-- Open Hours Console — Stage 3 RLS Policies & Security Functions
-- Enforces role-based and record-level access control directly in PostgreSQL
-- using auth.uid() -> public.profiles + team_members.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper Security Functions (SECURITY DEFINER, locked search_path)
-- ----------------------------------------------------------------------------

create or replace function public.oh_canonical_role(raw_role text)
returns text
language sql
immutable
as $$
  select case
    when raw_role is null or btrim(raw_role) = '' then 'Account Manager'
    when regexp_replace(lower(btrim(raw_role)), '[\s_-]+', '', 'g') in ('founder', 'admin') then 'Admin'
    when regexp_replace(lower(btrim(raw_role)), '[\s_-]+', '', 'g') = 'accountmanager' then 'Account Manager'
    when regexp_replace(lower(btrim(raw_role)), '[\s_-]+', '', 'g') = 'developer' then 'Developer'
    when regexp_replace(lower(btrim(raw_role)), '[\s_-]+', '', 'g') = 'adsmanager' then 'Ads Manager'
    when regexp_replace(lower(btrim(raw_role)), '[\s_-]+', '', 'g') = 'client' then 'Client'
    when regexp_replace(lower(btrim(raw_role)), '[\s_-]+', '', 'g') = 'partner' then 'Partner'
    else 'Account Manager'
  end;
$$;

create or replace function public.oh_is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and coalesce(p.is_active, true) = true
  );
$$;

create or replace function public.oh_current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select public.oh_canonical_role(p.role)
      from public.profiles p
      where p.id = auth.uid()
        and coalesce(p.is_active, true) = true
      limit 1
    ),
    'Anonymous'
  );
$$;

create or replace function public.oh_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.oh_is_active_user() and public.oh_current_role() = 'Admin';
$$;

create or replace function public.oh_is_admin_or_am()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.oh_is_active_user() and public.oh_current_role() in ('Admin', 'Account Manager');
$$;

create or replace function public.oh_is_internal()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.oh_is_active_user()
    and public.oh_current_role() in ('Admin', 'Account Manager', 'Developer', 'Ads Manager');
$$;

create or replace function public.oh_is_studio_role()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.oh_is_active_user()
    and public.oh_current_role() in ('Admin', 'Account Manager', 'Developer');
$$;

create or replace function public.oh_is_finance_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.oh_is_active_user()
    and (
      public.oh_current_role() = 'Admin'
      or (
        public.oh_current_role() = 'Account Manager'
        and coalesce(
          (
            select (p.permissions->>'canSeeRevenuePayments')::boolean
            from public.profiles p
            where p.id = auth.uid()
            limit 1
          ),
          true
        ) = true
      )
    );
$$;

create or replace function public.oh_client_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p.client_id, p.target_entity_id)
  from public.profiles p
  where p.id = auth.uid()
    and coalesce(p.is_active, true) = true
  limit 1;
$$;

create or replace function public.oh_partner_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p.partner_id, p.target_entity_id)
  from public.profiles p
  where p.id = auth.uid()
    and coalesce(p.is_active, true) = true
  limit 1;
$$;

-- ----------------------------------------------------------------------------
-- 2. Enable RLS on ALL workspace & MCP tables
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.suppression_list enable row level security;
alter table public.leads enable row level security;
alter table public.lead_custom_fields enable row level security;
alter table public.lead_activities enable row level security;
alter table public.follow_up_tasks enable row level security;
alter table public.outreach_channels enable row level security;
alter table public.channel_stages enable row level security;
alter table public.channel_sequences enable row level security;
alter table public.message_templates enable row level security;
alter table public.sequence_versions enable row level security;
alter table public.outreach_logs enable row level security;
alter table public.partners enable row level security;
alter table public.partner_activities enable row level security;
alter table public.proposals enable row level security;
alter table public.clients enable row level security;
alter table public.projects enable row level security;
alter table public.project_requests enable row level security;
alter table public.client_files enable row level security;
alter table public.meetings enable row level security;
alter table public.tickets enable row level security;
alter table public.client_portals enable row level security;
alter table public.monthly_reports enable row level security;
alter table public.weekly_snapshots enable row level security;
alter table public.suggestion_templates enable row level security;
alter table public.client_suggestions enable row level security;
alter table public.applications enable row level security;
alter table public.portal_presets enable row level security;
alter table public.referral_credits enable row level security;
alter table public.referral_ledger enable row level security;
alter table public.website_templates enable row level security;
alter table public.template_sources enable row level security;
alter table public.website_projects enable row level security;
alter table public.demo_sites enable row level security;
alter table public.demo_pins enable row level security;
alter table public.reveal_tokens enable row level security;
alter table public.custom_versions enable row level security;
alter table public.team_members enable row level security;
alter table public.sub_teams enable row level security;
alter table public.sub_team_members enable row level security;
alter table public.sub_team_clients enable row level security;
alter table public.team_requests enable row level security;
alter table public.time_entries enable row level security;
alter table public.in_app_notifications enable row level security;
alter table public.payments enable row level security;
alter table public.invoices enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.mcp_confirmations enable row level security;
alter table public.mcp_idempotency_records enable row level security;
alter table public.mcp_audit_logs enable row level security;
alter table public.mcp_connected_apps enable row level security;
alter table public.workspace_backups enable row level security;
alter table public.workspace_sync_runs enable row level security;

-- ----------------------------------------------------------------------------
-- 3. Drop & recreate additive policies safely (idempotent)
-- ----------------------------------------------------------------------------

-- PROFILES
drop policy if exists oh_profiles_self_select on public.profiles;
create policy oh_profiles_self_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.oh_is_admin());

drop policy if exists oh_profiles_admin_update on public.profiles;
create policy oh_profiles_admin_update on public.profiles
  for update to authenticated
  using (public.oh_is_admin())
  with check (public.oh_is_admin());

-- LEADS & CRM
drop policy if exists oh_leads_internal_select on public.leads;
create policy oh_leads_internal_select on public.leads
  for select to authenticated
  using (public.oh_is_internal());

drop policy if exists oh_leads_sales_write on public.leads;
create policy oh_leads_sales_write on public.leads
  for all to authenticated
  using (public.oh_current_role() in ('Admin', 'Account Manager', 'Ads Manager'))
  with check (public.oh_current_role() in ('Admin', 'Account Manager', 'Ads Manager'));

drop policy if exists oh_lead_custom_fields_rw on public.lead_custom_fields;
create policy oh_lead_custom_fields_rw on public.lead_custom_fields
  for select to authenticated
  using (public.oh_is_internal());

drop policy if exists oh_lead_custom_fields_admin_write on public.lead_custom_fields;
create policy oh_lead_custom_fields_admin_write on public.lead_custom_fields
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_lead_activities_rw on public.lead_activities;
create policy oh_lead_activities_rw on public.lead_activities
  for select to authenticated
  using (public.oh_is_internal());

drop policy if exists oh_lead_activities_insert on public.lead_activities;
create policy oh_lead_activities_insert on public.lead_activities
  for insert to authenticated
  with check (public.oh_is_internal());

drop policy if exists oh_follow_up_tasks_rw on public.follow_up_tasks;
create policy oh_follow_up_tasks_rw on public.follow_up_tasks
  for all to authenticated
  using (public.oh_is_internal())
  with check (public.oh_is_internal());

-- OUTREACH & CHANNELS & SUPPRESSION
drop policy if exists oh_suppression_select on public.suppression_list;
create policy oh_suppression_select on public.suppression_list
  for select to authenticated
  using (public.oh_is_internal());

drop policy if exists oh_suppression_write on public.suppression_list;
create policy oh_suppression_write on public.suppression_list
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_outreach_channels_select on public.outreach_channels;
create policy oh_outreach_channels_select on public.outreach_channels
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_outreach_channels_write on public.outreach_channels;
create policy oh_outreach_channels_write on public.outreach_channels
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_channel_stages_select on public.channel_stages;
create policy oh_channel_stages_select on public.channel_stages
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_channel_stages_write on public.channel_stages;
create policy oh_channel_stages_write on public.channel_stages
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_channel_sequences_select on public.channel_sequences;
create policy oh_channel_sequences_select on public.channel_sequences
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_channel_sequences_write on public.channel_sequences;
create policy oh_channel_sequences_write on public.channel_sequences
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_message_templates_select on public.message_templates;
create policy oh_message_templates_select on public.message_templates
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_message_templates_write on public.message_templates;
create policy oh_message_templates_write on public.message_templates
  for all to authenticated using (public.oh_current_role() in ('Admin', 'Account Manager', 'Ads Manager'))
  with check (public.oh_current_role() in ('Admin', 'Account Manager', 'Ads Manager'));

drop policy if exists oh_sequence_versions_select on public.sequence_versions;
create policy oh_sequence_versions_select on public.sequence_versions
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_sequence_versions_write on public.sequence_versions;
create policy oh_sequence_versions_write on public.sequence_versions
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_outreach_logs_select on public.outreach_logs;
create policy oh_outreach_logs_select on public.outreach_logs
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_outreach_logs_insert on public.outreach_logs;
create policy oh_outreach_logs_insert on public.outreach_logs
  for insert to authenticated with check (public.oh_current_role() in ('Admin', 'Account Manager', 'Ads Manager'));

-- PARTNERS & PROPOSALS
drop policy if exists oh_partners_select on public.partners;
create policy oh_partners_select on public.partners
  for select to authenticated
  using (
    public.oh_is_admin_or_am()
    or (public.oh_current_role() = 'Partner' and id = public.oh_partner_id())
  );
drop policy if exists oh_partners_write on public.partners;
create policy oh_partners_write on public.partners
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_partner_activities_rw on public.partner_activities;
create policy oh_partner_activities_rw on public.partner_activities
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_proposals_select on public.proposals;
create policy oh_proposals_select on public.proposals
  for select to authenticated
  using (
    public.oh_is_admin_or_am()
    or (public.oh_current_role() = 'Partner' and partner_id = public.oh_partner_id())
  );
drop policy if exists oh_proposals_write on public.proposals;
create policy oh_proposals_write on public.proposals
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

-- CLIENTS & DELIVERY & PORTALS
drop policy if exists oh_clients_select on public.clients;
create policy oh_clients_select on public.clients
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and id = public.oh_client_id())
    or (public.oh_current_role() = 'Partner' and source_partner_id = public.oh_partner_id())
  );
drop policy if exists oh_clients_write on public.clients;
create policy oh_clients_write on public.clients
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_projects_select on public.projects;
create policy oh_projects_select on public.projects
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_projects_write on public.projects;
create policy oh_projects_write on public.projects
  for all to authenticated
  using (public.oh_current_role() in ('Admin', 'Account Manager', 'Developer'))
  with check (public.oh_current_role() in ('Admin', 'Account Manager', 'Developer'));

drop policy if exists oh_requests_select on public.project_requests;
create policy oh_requests_select on public.project_requests
  for select to authenticated
  using (
    public.oh_is_internal()
    or (
      public.oh_current_role() = 'Client'
      and client_id = public.oh_client_id()
      and coalesce((data->>'visibleToClient')::boolean, true) = true
    )
  );
drop policy if exists oh_requests_write on public.project_requests;
create policy oh_requests_write on public.project_requests
  for all to authenticated
  using (
    public.oh_current_role() in ('Admin', 'Account Manager', 'Developer')
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  )
  with check (
    public.oh_current_role() in ('Admin', 'Account Manager', 'Developer')
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );

drop policy if exists oh_files_select on public.client_files;
create policy oh_files_select on public.client_files
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and visible_to_client = true)
  );
drop policy if exists oh_files_write on public.client_files;
create policy oh_files_write on public.client_files
  for all to authenticated
  using (
    public.oh_current_role() in ('Admin', 'Account Manager', 'Developer')
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and visible_to_client = true)
  )
  with check (
    public.oh_current_role() in ('Admin', 'Account Manager', 'Developer')
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and visible_to_client = true)
  );

drop policy if exists oh_meetings_select on public.meetings;
create policy oh_meetings_select on public.meetings
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_meetings_write on public.meetings;
create policy oh_meetings_write on public.meetings
  for all to authenticated
  using (public.oh_current_role() in ('Admin', 'Account Manager', 'Developer'))
  with check (public.oh_current_role() in ('Admin', 'Account Manager', 'Developer'));

drop policy if exists oh_tickets_select on public.tickets;
create policy oh_tickets_select on public.tickets
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_tickets_write on public.tickets;
create policy oh_tickets_write on public.tickets
  for all to authenticated
  using (
    public.oh_current_role() in ('Admin', 'Account Manager', 'Developer')
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  )
  with check (
    public.oh_current_role() in ('Admin', 'Account Manager', 'Developer')
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );

drop policy if exists oh_portals_select on public.client_portals;
create policy oh_portals_select on public.client_portals
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_portals_write on public.client_portals;
create policy oh_portals_write on public.client_portals
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_monthly_reports_select on public.monthly_reports;
create policy oh_monthly_reports_select on public.monthly_reports
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and status = 'Published')
  );
drop policy if exists oh_monthly_reports_write on public.monthly_reports;
create policy oh_monthly_reports_write on public.monthly_reports
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_weekly_snapshots_select on public.weekly_snapshots;
create policy oh_weekly_snapshots_select on public.weekly_snapshots
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and status = 'Published')
  );
drop policy if exists oh_weekly_snapshots_write on public.weekly_snapshots;
create policy oh_weekly_snapshots_write on public.weekly_snapshots
  for all to authenticated
  using (public.oh_is_admin_or_am())
  with check (public.oh_is_admin_or_am());

drop policy if exists oh_suggestion_templates_select on public.suggestion_templates;
create policy oh_suggestion_templates_select on public.suggestion_templates
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_suggestion_templates_write on public.suggestion_templates;
create policy oh_suggestion_templates_write on public.suggestion_templates
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_client_suggestions_select on public.client_suggestions;
create policy oh_client_suggestions_select on public.client_suggestions
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and status <> 'Draft')
  );
drop policy if exists oh_client_suggestions_write on public.client_suggestions;
create policy oh_client_suggestions_write on public.client_suggestions
  for all to authenticated
  using (
    public.oh_is_admin_or_am()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and status <> 'Draft')
  )
  with check (
    public.oh_is_admin_or_am()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id() and status <> 'Draft')
  );

drop policy if exists oh_applications_select on public.applications;
create policy oh_applications_select on public.applications
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_applications_write on public.applications;
create policy oh_applications_write on public.applications
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_portal_presets_select on public.portal_presets;
create policy oh_portal_presets_select on public.portal_presets
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_portal_presets_write on public.portal_presets;
create policy oh_portal_presets_write on public.portal_presets
  for all to authenticated using (public.oh_is_admin()) with check (public.oh_is_admin());

drop policy if exists oh_referral_credits_select on public.referral_credits;
create policy oh_referral_credits_select on public.referral_credits
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_referral_credits_write on public.referral_credits;
create policy oh_referral_credits_write on public.referral_credits
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_referral_ledger_select on public.referral_ledger;
create policy oh_referral_ledger_select on public.referral_ledger
  for select to authenticated
  using (
    public.oh_is_internal()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_referral_ledger_write on public.referral_ledger;
create policy oh_referral_ledger_write on public.referral_ledger
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

-- WEBSITE STUDIO (Ads Manager excluded)
drop policy if exists oh_website_templates_rw on public.website_templates;
create policy oh_website_templates_rw on public.website_templates
  for all to authenticated using (public.oh_is_studio_role()) with check (public.oh_is_studio_role());

drop policy if exists oh_template_sources_rw on public.template_sources;
create policy oh_template_sources_rw on public.template_sources
  for all to authenticated using (public.oh_is_studio_role()) with check (public.oh_is_studio_role());

drop policy if exists oh_website_projects_select on public.website_projects;
create policy oh_website_projects_select on public.website_projects
  for select to authenticated
  using (
    public.oh_is_studio_role()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );
drop policy if exists oh_website_projects_write on public.website_projects;
create policy oh_website_projects_write on public.website_projects
  for all to authenticated
  using (
    public.oh_is_studio_role()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  )
  with check (
    public.oh_is_studio_role()
    or (public.oh_current_role() = 'Client' and client_id = public.oh_client_id())
  );

drop policy if exists oh_demo_sites_rw on public.demo_sites;
create policy oh_demo_sites_rw on public.demo_sites
  for all to authenticated using (public.oh_is_studio_role()) with check (public.oh_is_studio_role());

drop policy if exists oh_demo_pins_rw on public.demo_pins;
create policy oh_demo_pins_rw on public.demo_pins
  for all to authenticated
  using (
    public.oh_is_studio_role()
    or (
      public.oh_current_role() = 'Client'
      and exists (
        select 1 from public.website_projects wp
        where wp.id = project_id and wp.client_id = public.oh_client_id()
      )
    )
  )
  with check (
    public.oh_is_studio_role()
    or (
      public.oh_current_role() = 'Client'
      and exists (
        select 1 from public.website_projects wp
        where wp.id = project_id and wp.client_id = public.oh_client_id()
      )
    )
  );

drop policy if exists oh_reveal_tokens_rw on public.reveal_tokens;
create policy oh_reveal_tokens_rw on public.reveal_tokens
  for all to authenticated using (public.oh_is_studio_role()) with check (public.oh_is_studio_role());

drop policy if exists oh_custom_versions_select on public.custom_versions;
create policy oh_custom_versions_select on public.custom_versions
  for select to authenticated
  using (
    public.oh_is_studio_role()
    or (
      public.oh_current_role() = 'Client'
      and status <> 'Draft'
      and exists (
        select 1 from public.website_projects wp
        where wp.id = project_id and wp.client_id = public.oh_client_id()
      )
    )
  );
drop policy if exists oh_custom_versions_write on public.custom_versions;
create policy oh_custom_versions_write on public.custom_versions
  for all to authenticated
  using (public.oh_is_studio_role())
  with check (public.oh_is_studio_role());

-- TEAM, SUB-TEAMS, TIME & NOTIFICATIONS
drop policy if exists oh_team_members_select on public.team_members;
create policy oh_team_members_select on public.team_members
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_team_members_write on public.team_members;
create policy oh_team_members_write on public.team_members
  for all to authenticated using (public.oh_is_admin()) with check (public.oh_is_admin());

drop policy if exists oh_sub_teams_select on public.sub_teams;
create policy oh_sub_teams_select on public.sub_teams
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_sub_teams_write on public.sub_teams;
create policy oh_sub_teams_write on public.sub_teams
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_sub_team_members_select on public.sub_team_members;
create policy oh_sub_team_members_select on public.sub_team_members
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_sub_team_members_write on public.sub_team_members;
create policy oh_sub_team_members_write on public.sub_team_members
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_sub_team_clients_select on public.sub_team_clients;
create policy oh_sub_team_clients_select on public.sub_team_clients
  for select to authenticated using (public.oh_is_internal());
drop policy if exists oh_sub_team_clients_write on public.sub_team_clients;
create policy oh_sub_team_clients_write on public.sub_team_clients
  for all to authenticated using (public.oh_is_admin_or_am()) with check (public.oh_is_admin_or_am());

drop policy if exists oh_team_requests_rw on public.team_requests;
create policy oh_team_requests_rw on public.team_requests
  for all to authenticated using (public.oh_is_internal()) with check (public.oh_is_internal());

drop policy if exists oh_time_entries_rw on public.time_entries;
create policy oh_time_entries_rw on public.time_entries
  for all to authenticated using (public.oh_is_internal()) with check (public.oh_is_internal());

drop policy if exists oh_notifications_rw on public.in_app_notifications;
create policy oh_notifications_rw on public.in_app_notifications
  for all to authenticated using (public.oh_is_internal()) with check (public.oh_is_internal());

-- FINANCE (Strict isolation: Developer, Ads Manager, Client, Partner NEVER allowed)
drop policy if exists oh_payments_strict on public.payments;
create policy oh_payments_strict on public.payments
  for all to authenticated
  using (public.oh_is_finance_allowed())
  with check (public.oh_is_finance_allowed());

drop policy if exists oh_invoices_strict on public.invoices;
create policy oh_invoices_strict on public.invoices
  for all to authenticated
  using (public.oh_is_finance_allowed())
  with check (public.oh_is_finance_allowed());

-- WORKSPACE SETTINGS
drop policy if exists oh_workspace_settings_select on public.workspace_settings;
create policy oh_workspace_settings_select on public.workspace_settings
  for select to authenticated
  using (
    (public.oh_is_internal() and key <> 'packages_settings')
    or (key = 'packages_settings' and public.oh_is_finance_allowed())
    or (key in ('portal_experience_config', 'referral_programme_config', 'portal_features_default') and public.oh_current_role() = 'Client')
  );

drop policy if exists oh_workspace_settings_write on public.workspace_settings;
create policy oh_workspace_settings_write on public.workspace_settings
  for all to authenticated
  using (public.oh_is_admin() or (public.oh_is_admin_or_am() and key in ('daily_send_limit', 'sequence_timezone_settings', 'application_settings')))
  with check (public.oh_is_admin() or (public.oh_is_admin_or_am() and key in ('daily_send_limit', 'sequence_timezone_settings', 'application_settings')));

-- MCP CONFIRMATIONS & IDEMPOTENCY (Strictly self-owned by actor_user_id)
drop policy if exists oh_mcp_confirmations_self on public.mcp_confirmations;
create policy oh_mcp_confirmations_self on public.mcp_confirmations
  for all to authenticated
  using (actor_user_id = auth.uid() and public.oh_is_active_user())
  with check (actor_user_id = auth.uid() and public.oh_is_active_user());

drop policy if exists oh_mcp_idempotency_self on public.mcp_idempotency_records;
create policy oh_mcp_idempotency_self on public.mcp_idempotency_records
  for all to authenticated
  using (actor_user_id = auth.uid() and public.oh_is_active_user())
  with check (actor_user_id = auth.uid() and public.oh_is_active_user());

-- MCP AUDIT LOGS, CONNECTED APPS, BACKUPS, SYNC RUNS
drop policy if exists oh_mcp_audit_select on public.mcp_audit_logs;
create policy oh_mcp_audit_select on public.mcp_audit_logs
  for select to authenticated
  using (public.oh_is_admin_or_am() or actor_user_id = auth.uid());

drop policy if exists oh_mcp_audit_insert on public.mcp_audit_logs;
create policy oh_mcp_audit_insert on public.mcp_audit_logs
  for insert to authenticated
  with check (actor_user_id = auth.uid() and public.oh_is_active_user());

drop policy if exists oh_mcp_apps_select on public.mcp_connected_apps;
create policy oh_mcp_apps_select on public.mcp_connected_apps
  for select to authenticated
  using (public.oh_is_admin() or user_id = auth.uid());

drop policy if exists oh_mcp_apps_write on public.mcp_connected_apps;
drop policy if exists oh_mcp_apps_insert on public.mcp_connected_apps;
create policy oh_mcp_apps_insert on public.mcp_connected_apps
  for insert to authenticated
  with check (public.oh_is_admin() or (user_id = auth.uid() and status = 'active'));

drop policy if exists oh_mcp_apps_update on public.mcp_connected_apps;
create policy oh_mcp_apps_update on public.mcp_connected_apps
  for update to authenticated
  using (public.oh_is_admin() or (user_id = auth.uid() and status <> 'revoked'))
  with check (public.oh_is_admin() or user_id = auth.uid());

drop policy if exists oh_mcp_apps_delete on public.mcp_connected_apps;
create policy oh_mcp_apps_delete on public.mcp_connected_apps
  for delete to authenticated
  using (public.oh_is_admin());

drop policy if exists oh_workspace_backups_admin on public.workspace_backups;
create policy oh_workspace_backups_admin on public.workspace_backups
  for all to authenticated
  using (public.oh_is_admin())
  with check (public.oh_is_admin());

drop policy if exists oh_workspace_sync_runs_admin on public.workspace_sync_runs;
create policy oh_workspace_sync_runs_admin on public.workspace_sync_runs
  for all to authenticated
  using (public.oh_is_admin())
  with check (public.oh_is_admin());

-- ----------------------------------------------------------------------------
-- 4. Security & Operational RPCs
-- ----------------------------------------------------------------------------

create or replace function public.get_my_mcp_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_member public.team_members%rowtype;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_profile from public.profiles where id = auth.uid() limit 1;
  if not found or coalesce(v_profile.is_active, true) = false then
    raise exception 'Active profile not found';
  end if;

  v_role := public.oh_canonical_role(v_profile.role);

  if v_profile.email is not null then
    select * into v_member from public.team_members where lower(email) = lower(v_profile.email) limit 1;
  end if;

  return jsonb_build_object(
    'id', v_profile.id,
    'email', v_profile.email,
    'display_name', v_profile.display_name,
    'role', v_role,
    'is_active', coalesce(v_profile.is_active, true),
    'client_id', coalesce(v_profile.client_id, case when v_role = 'Client' then v_profile.target_entity_id else null end),
    'partner_id', coalesce(v_profile.partner_id, case when v_role = 'Partner' then v_profile.target_entity_id else null end),
    'permissions', coalesce(v_profile.permissions, v_member.data->'permissions', '{}'::jsonb)
  );
end;
$$;

create or replace function public.consume_mcp_confirmation(
  p_token_hash text,
  p_tool_name text,
  p_payload_hash text
)
returns public.mcp_confirmations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.mcp_confirmations%rowtype;
begin
  if auth.uid() is null or not public.oh_is_active_user() then
    raise exception 'Active authenticated user required';
  end if;

  update public.mcp_confirmations
  set consumed_at = now()
  where token_hash = p_token_hash
    and actor_user_id = auth.uid()
    and tool_name = p_tool_name
    and payload_hash = p_payload_hash
    and consumed_at is null
    and expires_at > now()
  returning * into v_row;

  if not found then
    raise exception 'Invalid, mismatched, already used, or expired confirmation token';
  end if;

  return v_row;
end;
$$;

create or replace function public.revoke_mcp_connected_app(p_app_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.oh_is_active_user() then
    raise exception 'Authentication required';
  end if;

  update public.mcp_connected_apps
  set status = 'revoked',
      revoked_at = now(),
      revoked_by = auth.uid()
  where id = p_app_id
    and (public.oh_is_admin() or user_id = auth.uid());

  return found;
end;
$$;

revoke all on function public.get_my_mcp_profile() from public;
grant execute on function public.get_my_mcp_profile() to authenticated;

revoke all on function public.consume_mcp_confirmation(text, text, text) from public;
grant execute on function public.consume_mcp_confirmation(text, text, text) to authenticated;

revoke all on function public.revoke_mcp_connected_app(uuid) from public;
grant execute on function public.revoke_mcp_connected_app(uuid) to authenticated;
