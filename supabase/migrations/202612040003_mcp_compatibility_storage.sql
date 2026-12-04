-- Additive MCP storage compatible with the existing Open Hours relational schema.
-- Existing CRM, finance, identity and website tables/policies are intentionally untouched.

alter table public.profiles
  add column if not exists email text,
  add column if not exists permissions jsonb;

create table public.mcp_workspace_records (
  id text primary key,
  collection text not null,
  record_id text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint mcp_workspace_records_collection_record_unique unique (collection, record_id),
  constraint mcp_workspace_records_data_object check (jsonb_typeof(data) = 'object'),
  constraint mcp_workspace_records_data_id check (data ->> 'id' = record_id)
);

create index mcp_workspace_records_collection_idx
  on public.mcp_workspace_records (collection, updated_at desc);
create index mcp_workspace_records_client_id_idx
  on public.mcp_workspace_records ((data ->> 'clientId'));
create index mcp_workspace_records_partner_id_idx
  on public.mcp_workspace_records ((data ->> 'partnerId'));

create table public.mcp_workspace_private_records (
  id text primary key,
  collection text not null,
  record_id text not null,
  sensitivity text not null check (sensitivity in ('finance', 'contact', 'cost')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint mcp_workspace_private_records_unique unique (collection, record_id, sensitivity),
  constraint mcp_workspace_private_records_data_object check (jsonb_typeof(data) = 'object')
);

create index mcp_workspace_private_records_lookup_idx
  on public.mcp_workspace_private_records (collection, record_id, sensitivity);

create table public.workspace_settings (
  key text primary key,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table public.mcp_confirmations (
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
create index mcp_confirmations_actor_idx
  on public.mcp_confirmations (actor_user_id, created_at desc);

create table public.mcp_idempotency_records (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null,
  tool_name text not null,
  idempotency_key text not null,
  request_hash text not null,
  response_json jsonb not null,
  created_at timestamptz not null default now(),
  constraint mcp_idempotency_records_actor_tool_key_unique
    unique (actor_user_id, tool_name, idempotency_key)
);

create table public.mcp_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  actor_email text,
  actor_role text,
  oauth_client_id text,
  tool_name text not null,
  action_type text not null,
  resource_type text,
  resource_id text,
  status text not null check (status in ('success', 'denied', 'validation_error', 'error')),
  request_summary jsonb not null default '{}'::jsonb,
  result_summary jsonb not null default '{}'::jsonb,
  confirmation_id uuid,
  idempotency_key text,
  error_message text,
  created_at timestamptz not null default now()
);
create index mcp_audit_logs_created_idx on public.mcp_audit_logs (created_at desc);
create index mcp_audit_logs_actor_idx on public.mcp_audit_logs (actor_user_id, created_at desc);

create table public.mcp_connected_apps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  client_id text not null,
  client_name text,
  scopes text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'revoked')),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz not null default now(),
  constraint mcp_connected_apps_user_client_unique unique (user_id, client_id)
);

create table public.workspace_backups (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  source text not null default 'manual',
  created_by uuid,
  entity_counts jsonb not null default '{}'::jsonb,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create table public.workspace_sync_runs (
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

-- All new public tables use RLS. No pre-existing RLS policies are altered.
alter table public.mcp_workspace_records enable row level security;
alter table public.mcp_workspace_private_records enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.mcp_confirmations enable row level security;
alter table public.mcp_idempotency_records enable row level security;
alter table public.mcp_audit_logs enable row level security;
alter table public.mcp_connected_apps enable row level security;
alter table public.workspace_backups enable row level security;
alter table public.workspace_sync_runs enable row level security;

revoke all on public.mcp_workspace_records from anon;
revoke all on public.mcp_workspace_private_records from anon;
revoke all on public.workspace_settings from anon;
revoke all on public.mcp_confirmations from anon;
revoke all on public.mcp_idempotency_records from anon;
revoke all on public.mcp_audit_logs from anon;
revoke all on public.mcp_connected_apps from anon;
revoke all on public.workspace_backups from anon;
revoke all on public.workspace_sync_runs from anon;

grant select, insert, update, delete on public.mcp_workspace_records to authenticated;
grant select, insert, update, delete on public.mcp_workspace_private_records to authenticated;
grant select, insert, update, delete on public.workspace_settings to authenticated;
grant select, insert, update on public.mcp_confirmations to authenticated;
grant select, insert, update on public.mcp_idempotency_records to authenticated;
grant select, insert on public.mcp_audit_logs to authenticated;
grant select, insert, update on public.mcp_connected_apps to authenticated;
grant select, insert on public.workspace_backups to authenticated;
grant select, insert, update on public.workspace_sync_runs to authenticated;

create policy mcp_workspace_records_select
on public.mcp_workspace_records for select to authenticated
using (
  (
    (select public.is_internal())
    and (
      collection not in ('leads','leadCustomFields','leadActivities','tasks','outreachLogs',
        'outreachChannels','channelStages','channelSequences','templates','sequenceVersions',
        'clients','partners')
      or (select public.is_sales_writer())
    )
    and (
      collection not in ('payments','invoices','referralCredits','referralLedger','proposals')
      or (select public.is_admin())
      or (
        public.current_app_role() = 'account_manager'
        and coalesce((
          select (p.permissions ->> 'canSeeRevenuePayments')::boolean
          from public.profiles p where p.id = (select auth.uid())
        ), true)
      )
    )
  )
  or (
    public.current_app_role() = 'client'
    and collection in ('clients','projects','requests','files','meetings','tickets','portals',
      'monthlyReports','weeklySnapshots','clientSuggestions')
    and (
      record_id = (select public.my_client_id())::text
      or data ->> 'clientId' = (select public.my_client_id())::text
    )
  )
  or (
    public.current_app_role() = 'partner'
    and (
      (collection = 'partners' and record_id = (select public.my_partner_id())::text)
      or (collection = 'partnerActivities' and data ->> 'partnerId' = (select public.my_partner_id())::text)
      or (collection = 'clients' and data ->> 'sourcePartnerId' = (select public.my_partner_id())::text)
    )
  )
);

create policy mcp_workspace_records_insert
on public.mcp_workspace_records for insert to authenticated
with check (
  (select public.is_admin())
  or (
    public.current_app_role() = 'account_manager'
    and (
      collection not in ('payments','invoices','referralCredits','referralLedger','proposals')
      or coalesce((
        select (p.permissions ->> 'canSeeRevenuePayments')::boolean
        from public.profiles p where p.id = (select auth.uid())
      ), true)
    )
  )
  or (
    public.current_app_role() = 'developer'
    and collection in ('websiteTemplates','templateSources','websiteProjects','demoSites','demoPins','revealTokens','customVersions')
  )
  or (
    public.current_app_role() = 'client'
    and collection in ('requests','tickets')
    and data ->> 'clientId' = (select public.my_client_id())::text
  )
);

create policy mcp_workspace_records_update
on public.mcp_workspace_records for update to authenticated
using (
  (select public.is_admin())
  or (
    public.current_app_role() = 'account_manager'
    and (
      collection not in ('payments','invoices','referralCredits','referralLedger','proposals')
      or coalesce((
        select (p.permissions ->> 'canSeeRevenuePayments')::boolean
        from public.profiles p where p.id = (select auth.uid())
      ), true)
    )
  )
  or (
    public.current_app_role() = 'developer'
    and collection in ('websiteTemplates','templateSources','websiteProjects','demoSites','demoPins','revealTokens','customVersions')
  )
  or (
    public.current_app_role() = 'client'
    and collection in ('requests','tickets')
    and data ->> 'clientId' = (select public.my_client_id())::text
  )
)
with check (
  (select public.is_admin())
  or (
    public.current_app_role() = 'account_manager'
    and (
      collection not in ('payments','invoices','referralCredits','referralLedger','proposals')
      or coalesce((
        select (p.permissions ->> 'canSeeRevenuePayments')::boolean
        from public.profiles p where p.id = (select auth.uid())
      ), true)
    )
  )
  or (
    public.current_app_role() = 'developer'
    and collection in ('websiteTemplates','templateSources','websiteProjects','demoSites','demoPins','revealTokens','customVersions')
  )
  or (
    public.current_app_role() = 'client'
    and collection in ('requests','tickets')
    and data ->> 'clientId' = (select public.my_client_id())::text
  )
);

create policy mcp_workspace_records_delete
on public.mcp_workspace_records for delete to authenticated
using (
  (select public.is_admin())
  or (
    public.current_app_role() = 'account_manager'
    and collection not in ('payments','invoices','referralCredits','referralLedger','proposals')
  )
);

create policy mcp_workspace_private_records_select
on public.mcp_workspace_private_records for select to authenticated
using (
  (select public.is_admin())
  or (
    sensitivity = 'finance'
    and public.current_app_role() = 'account_manager'
    and coalesce((
      select (p.permissions ->> 'canSeeRevenuePayments')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), true)
  )
  or (
    sensitivity = 'contact'
    and (select public.is_internal())
    and coalesce((
      select (p.permissions ->> 'canSeeClientContactDetails')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), true)
  )
  or (
    sensitivity = 'cost'
    and public.current_app_role() in ('account_manager','developer')
    and coalesce((
      select (p.permissions ->> 'canSeeCostRates')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
  )
);

create policy mcp_workspace_private_records_insert
on public.mcp_workspace_private_records for insert to authenticated
with check (
  (select public.is_admin())
  or (
    sensitivity = 'finance'
    and public.current_app_role() = 'account_manager'
    and coalesce((
      select (p.permissions ->> 'canSeeRevenuePayments')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), true)
  )
  or (
    sensitivity = 'contact'
    and (select public.is_sales_writer())
  )
  or (
    sensitivity = 'cost'
    and public.current_app_role() in ('account_manager','developer')
    and coalesce((
      select (p.permissions ->> 'canSeeCostRates')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
  )
);

create policy mcp_workspace_private_records_update
on public.mcp_workspace_private_records for update to authenticated
using (
  (select public.is_admin())
  or (
    sensitivity = 'finance'
    and public.current_app_role() = 'account_manager'
    and coalesce((
      select (p.permissions ->> 'canSeeRevenuePayments')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), true)
  )
  or (
    sensitivity = 'contact'
    and (select public.is_sales_writer())
  )
  or (
    sensitivity = 'cost'
    and public.current_app_role() in ('account_manager','developer')
    and coalesce((
      select (p.permissions ->> 'canSeeCostRates')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
  )
)
with check (
  (select public.is_admin())
  or (
    sensitivity = 'finance'
    and public.current_app_role() = 'account_manager'
    and coalesce((
      select (p.permissions ->> 'canSeeRevenuePayments')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), true)
  )
  or (
    sensitivity = 'contact'
    and (select public.is_sales_writer())
  )
  or (
    sensitivity = 'cost'
    and public.current_app_role() in ('account_manager','developer')
    and coalesce((
      select (p.permissions ->> 'canSeeCostRates')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
  )
);

create policy workspace_settings_select
on public.workspace_settings for select to authenticated
using (
  (select public.is_internal())
  and (
    key not in ('packages_settings','referral_programme_config')
    or (select public.is_admin())
    or (
      public.current_app_role() = 'account_manager'
      and coalesce((
        select (p.permissions ->> 'canSeeRevenuePayments')::boolean
        from public.profiles p where p.id = (select auth.uid())
      ), true)
    )
  )
);
create policy workspace_settings_insert
on public.workspace_settings for insert to authenticated
with check ((select public.is_admin()) or (select public.is_sales_writer()));
create policy workspace_settings_update
on public.workspace_settings for update to authenticated
using ((select public.is_admin()) or (select public.is_sales_writer()))
with check ((select public.is_admin()) or (select public.is_sales_writer()));

create policy mcp_confirmations_select
on public.mcp_confirmations for select to authenticated
using (actor_user_id = (select auth.uid()) or (select public.is_admin()));
create policy mcp_confirmations_insert
on public.mcp_confirmations for insert to authenticated
with check (actor_user_id = (select auth.uid()));
create policy mcp_confirmations_update
on public.mcp_confirmations for update to authenticated
using (actor_user_id = (select auth.uid()))
with check (actor_user_id = (select auth.uid()));

create policy mcp_idempotency_records_select
on public.mcp_idempotency_records for select to authenticated
using (actor_user_id = (select auth.uid()) or (select public.is_admin()));
create policy mcp_idempotency_records_insert
on public.mcp_idempotency_records for insert to authenticated
with check (actor_user_id = (select auth.uid()));
create policy mcp_idempotency_records_update
on public.mcp_idempotency_records for update to authenticated
using (actor_user_id = (select auth.uid()))
with check (actor_user_id = (select auth.uid()));

create policy mcp_audit_logs_select
on public.mcp_audit_logs for select to authenticated
using (actor_user_id = (select auth.uid()) or (select public.is_admin()));
create policy mcp_audit_logs_insert
on public.mcp_audit_logs for insert to authenticated
with check (actor_user_id = (select auth.uid()));

create policy mcp_connected_apps_select
on public.mcp_connected_apps for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy mcp_connected_apps_insert
on public.mcp_connected_apps for insert to authenticated
with check (user_id = (select auth.uid()));
create policy mcp_connected_apps_update
on public.mcp_connected_apps for update to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()))
with check (user_id = (select auth.uid()) or (select public.is_admin()));

create policy workspace_backups_select
on public.workspace_backups for select to authenticated
using ((select public.is_admin()));
create policy workspace_backups_insert
on public.workspace_backups for insert to authenticated
with check ((select public.is_admin()));

create policy workspace_sync_runs_select
on public.workspace_sync_runs for select to authenticated
using ((select public.is_admin()) or started_by = (select auth.uid()));
create policy workspace_sync_runs_insert
on public.workspace_sync_runs for insert to authenticated
with check ((select public.is_admin()) or started_by = (select auth.uid()));
create policy workspace_sync_runs_update
on public.workspace_sync_runs for update to authenticated
using ((select public.is_admin()) or started_by = (select auth.uid()))
with check ((select public.is_admin()) or started_by = (select auth.uid()));

create or replace function public.consume_mcp_confirmation(
  p_token_hash text,
  p_tool_name text,
  p_payload_hash text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_row public.mcp_confirmations;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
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
    return null;
  end if;

  return to_jsonb(v_row);
end;
$$;
grant execute on function public.consume_mcp_confirmation(text, text, text) to authenticated;

create or replace function public.revoke_mcp_connected_app(p_app_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  update public.mcp_connected_apps
  set status = 'revoked',
      revoked_at = now(),
      revoked_by = auth.uid()
  where id = p_app_id
    and (user_id = auth.uid() or public.is_admin())
  returning id into v_id;

  return v_id is not null;
end;
$$;
grant execute on function public.revoke_mcp_connected_app(uuid) to authenticated;
