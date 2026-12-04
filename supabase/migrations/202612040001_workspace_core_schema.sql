-- ============================================================================
-- Open Hours Console — Stage 3 Shared Workspace PostgreSQL Schema
-- Additive & idempotent migration: preserves existing tables (`profiles`,
-- `suppression_list`, `website_previews`, `website_campaigns`) and RPCs.
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Existing tables (ensure presence on fresh DB + non-destructive extensions)
create table if not exists public.profiles (
  id uuid primary key,
  role text not null default 'Account Manager',
  display_name text not null default 'User',
  full_name text,
  email text,
  is_active boolean not null default true,
  client_id text,
  partner_id text,
  target_entity_id text,
  permissions jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.profiles add column if not exists email text;
alter table if exists public.profiles add column if not exists permissions jsonb;
alter table if exists public.profiles add column if not exists updated_at timestamptz not null default now();

create table if not exists public.suppression_list (
  id text primary key default ('sup_' || replace(gen_random_uuid()::text, '-', '')),
  contact_value text not null,
  type text not null,
  reason text not null default 'Other',
  date_added text,
  added_by text not null default 'Admin',
  notes text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.website_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  template_key text not null,
  days integer not null default 14,
  item_count integer not null default 0,
  is_demo boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.website_previews (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references public.website_campaigns(id) on delete set null,
  label text,
  slug text,
  token text,
  template_key text not null,
  lead_snapshot jsonb,
  payload jsonb,
  expires_at timestamptz,
  revoked_at timestamptz,
  deleted_at timestamptz,
  view_count integer not null default 0,
  last_viewed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- 2. CRM & Sales Entities
create table if not exists public.leads (
  id text primary key,
  business_name text not null,
  specialty text not null default 'Other',
  country text not null default '',
  city text not null default '',
  stage text not null default 'New Lead',
  source text not null default 'Other',
  source_partner_id text,
  assigned_to text not null default '',
  score_total integer not null default 0,
  score_band text not null default 'COLD',
  client_id text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create index if not exists idx_leads_stage on public.leads(stage) where archived_at is null;
create index if not exists idx_leads_partner on public.leads(source_partner_id) where archived_at is null;

create table if not exists public.lead_custom_fields (
  id text primary key,
  field_key text not null,
  label text not null,
  field_type text not null default 'text',
  archived boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.lead_activities (
  id text primary key,
  lead_id text not null,
  activity_type text not null,
  created_by text not null default 'System',
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create index if not exists idx_lead_activities_lead_id on public.lead_activities(lead_id);

create table if not exists public.follow_up_tasks (
  id text primary key,
  lead_id text not null,
  status text not null default 'Pending',
  priority text not null default 'Normal',
  due_date text not null,
  assigned_to text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create index if not exists idx_follow_up_tasks_status on public.follow_up_tasks(status, due_date);

create table if not exists public.outreach_channels (
  id text primary key,
  name text not null,
  active boolean not null default true,
  is_archived boolean not null default false,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.channel_stages (
  id text primary key,
  channel_id text not null,
  name text not null,
  stage_type text not null default 'Open',
  sort_order integer not null default 0,
  is_archived boolean not null default false,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.channel_sequences (
  id text primary key,
  channel_id text not null,
  stage_id text not null,
  version_number integer not null default 1,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.message_templates (
  id text primary key,
  title text not null,
  channel text not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.sequence_versions (
  id text primary key,
  version_number integer not null,
  name text not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.outreach_logs (
  id text primary key,
  lead_id text not null,
  channel text not null,
  status text not null default 'Sent',
  sent_at timestamptz not null default now(),
  sent_by text not null default 'System',
  data jsonb not null default '{}'::jsonb
);
create index if not exists idx_outreach_logs_lead on public.outreach_logs(lead_id, sent_at desc);

-- 3. Partnerships & Proposals
create table if not exists public.partners (
  id text primary key,
  name text not null,
  organisation text not null default '',
  stage text not null default 'Identified',
  portal_login_email text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.partner_activities (
  id text primary key,
  partner_id text not null,
  activity_type text not null,
  created_by text not null default 'System',
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.proposals (
  id text primary key,
  title text not null,
  lead_id text,
  partner_id text,
  client_id text,
  status text not null default 'Draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- 4. Clients, Delivery, Portals, Reports, Applications, Referrals
create table if not exists public.clients (
  id text primary key,
  business_name text not null,
  specialty text not null default 'Other',
  package text not null default 'Regular',
  status text not null default 'Onboarding',
  account_manager_id text,
  source_partner_id text,
  portal_user_email text,
  referral_code text,
  monthly_fee_eur numeric not null default 0,
  setup_fee_eur numeric not null default 0,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create index if not exists idx_clients_partner on public.clients(source_partner_id) where archived_at is null;

create table if not exists public.projects (
  id text primary key,
  client_id text not null,
  current_stage_key text not null default 'Kickoff',
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create index if not exists idx_projects_client on public.projects(client_id);

create table if not exists public.project_requests (
  id text primary key,
  client_id text not null,
  status text not null default 'Open',
  request_type text not null default 'General',
  assigned_to text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.client_files (
  id text primary key,
  client_id text not null,
  folder text not null default 'Client Uploads',
  visible_to_client boolean not null default true,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.meetings (
  id text primary key,
  client_id text not null,
  meeting_type text not null default 'Check-in',
  scheduled_at text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.tickets (
  id text primary key,
  client_id text not null,
  status text not null default 'Open',
  priority text not null default 'Medium',
  assigned_to text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.client_portals (
  id text primary key,
  client_id text not null unique,
  portal_enabled boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.monthly_reports (
  id text primary key,
  client_id text not null,
  month_key text not null,
  status text not null default 'Draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.weekly_snapshots (
  id text primary key,
  client_id text not null,
  week_start text not null,
  status text not null default 'Draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.suggestion_templates (
  id text primary key,
  title text not null,
  category text,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.client_suggestions (
  id text primary key,
  client_id text not null,
  status text not null default 'Draft',
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.applications (
  id text primary key,
  business_name text not null,
  email text,
  status text not null default 'New',
  converted_client_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.portal_presets (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.referral_credits (
  id text primary key,
  client_id text not null,
  referred_client_id text,
  status text not null default 'Pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.referral_ledger (
  id text primary key,
  client_id text not null,
  month_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- 5. Website Studio Entities
create table if not exists public.website_templates (
  id text primary key,
  name text not null,
  template_key text,
  template_type text not null default 'html',
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.template_sources (
  id text primary key,
  name text not null,
  repo_url text not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.website_projects (
  id text primary key,
  title text not null,
  lead_id text,
  client_id text,
  mode text not null default 'html',
  status text not null default 'Draft',
  deleted_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.demo_sites (
  id text primary key,
  lead_id text,
  client_id text,
  status text not null default 'Draft',
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.demo_pins (
  id text primary key,
  project_id text not null,
  status text not null default 'Open',
  author_role text not null default 'Internal',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.reveal_tokens (
  id text primary key,
  project_id text not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.custom_versions (
  id text primary key,
  project_id text not null,
  status text not null default 'Draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- 6. Team, Sub-Teams, Time Tracking & Notifications
create table if not exists public.team_members (
  id text primary key,
  name text not null,
  email text not null,
  role text not null,
  status text not null default 'Active',
  deactivated_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.sub_teams (
  id text primary key,
  name text not null,
  archived_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.sub_team_members (
  id text primary key,
  sub_team_id text not null,
  member_id text not null,
  role_label text not null default '',
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.sub_team_clients (
  id text primary key,
  sub_team_id text not null,
  client_id text not null,
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.team_requests (
  id text primary key,
  member_id text,
  client_id text,
  status text not null default 'Open',
  priority text not null default 'Normal',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.time_entries (
  id text primary key,
  member_id text not null,
  client_id text,
  task_id text,
  source text not null default 'timer',
  duration_minutes integer not null default 0,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.in_app_notifications (
  id text primary key,
  target_role text,
  target_member_id text,
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- 7. Finance Entities (Strict Admin / authorized AM isolation)
create table if not exists public.payments (
  id text primary key,
  client_id text not null,
  invoice_id text,
  status text not null default 'Pending',
  amount_eur numeric not null default 0,
  paid_at text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.invoices (
  id text primary key,
  client_id text not null,
  invoice_number text not null,
  status text not null default 'Draft',
  total_eur numeric not null default 0,
  due_date text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- 8. Singleton Settings Store (keyed config objects)
create table if not exists public.workspace_settings (
  key text primary key,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- 9. MCP Governance, Confirmations, Idempotency, Audit, Backups & Sync Runs
create table if not exists public.mcp_confirmations (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  actor_user_id uuid not null,
  actor_role text not null,
  tool_name text not null,
  payload_hash text not null,
  preview_summary jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_mcp_confirmations_actor on public.mcp_confirmations(actor_user_id, created_at desc);

create table if not exists public.mcp_idempotency_records (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null,
  tool_name text not null,
  idempotency_key text not null,
  request_hash text not null,
  response_json jsonb not null,
  created_at timestamptz not null default now(),
  unique (actor_user_id, tool_name, idempotency_key)
);

create table if not exists public.mcp_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  actor_email text,
  actor_role text,
  oauth_client_id text,
  tool_name text not null,
  action_type text not null,
  resource_type text,
  resource_id text,
  status text not null,
  request_summary jsonb not null default '{}'::jsonb,
  result_summary jsonb not null default '{}'::jsonb,
  confirmation_id uuid,
  idempotency_key text,
  error_message text,
  created_at timestamptz not null default now()
);
create index if not exists idx_mcp_audit_created on public.mcp_audit_logs(created_at desc);
create index if not exists idx_mcp_audit_actor on public.mcp_audit_logs(actor_user_id, created_at desc);

create table if not exists public.mcp_connected_apps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  client_id text not null,
  client_name text,
  scopes text[] not null default '{}',
  status text not null default 'active',
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz not null default now(),
  unique (user_id, client_id)
);

create table if not exists public.workspace_backups (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  source text not null default 'manual',
  created_by uuid,
  entity_counts jsonb not null default '{}'::jsonb,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_sync_runs (
  id uuid primary key default gen_random_uuid(),
  started_by uuid,
  mode text not null,
  status text not null,
  entity_counts jsonb not null default '{}'::jsonb,
  conflicts jsonb not null default '[]'::jsonb,
  errors jsonb not null default '[]'::jsonb,
  backup_id uuid references public.workspace_backups(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
