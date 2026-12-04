-- Fail closed for sensitive workspace permissions.
-- A missing per-profile permission must not silently grant access.
drop policy if exists mcp_workspace_records_select on public.mcp_workspace_records;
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
        ), false)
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

drop policy if exists mcp_workspace_records_insert on public.mcp_workspace_records;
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
      ), false)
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

drop policy if exists mcp_workspace_records_update on public.mcp_workspace_records;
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
      ), false)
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
      ), false)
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

drop policy if exists mcp_workspace_private_records_select on public.mcp_workspace_private_records;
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
    ), false)
  )
  or (
    sensitivity = 'contact'
    and (select public.is_internal())
    and coalesce((
      select (p.permissions ->> 'canSeeClientContactDetails')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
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

drop policy if exists mcp_workspace_private_records_insert on public.mcp_workspace_private_records;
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
    ), false)
  )
  or (sensitivity = 'contact' and (select public.is_sales_writer()))
  or (
    sensitivity = 'cost'
    and public.current_app_role() in ('account_manager','developer')
    and coalesce((
      select (p.permissions ->> 'canSeeCostRates')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
  )
);

drop policy if exists mcp_workspace_private_records_update on public.mcp_workspace_private_records;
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
    ), false)
  )
  or (sensitivity = 'contact' and (select public.is_sales_writer()))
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
    ), false)
  )
  or (sensitivity = 'contact' and (select public.is_sales_writer()))
  or (
    sensitivity = 'cost'
    and public.current_app_role() in ('account_manager','developer')
    and coalesce((
      select (p.permissions ->> 'canSeeCostRates')::boolean
      from public.profiles p where p.id = (select auth.uid())
    ), false)
  )
);

drop policy if exists workspace_settings_select on public.workspace_settings;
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
      ), false)
    )
  )
);
