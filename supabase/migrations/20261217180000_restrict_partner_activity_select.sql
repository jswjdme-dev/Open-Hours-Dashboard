-- Prevent Developer / Ads Manager roles from reading partnership activity logs.
-- These roles do not receive the Partnerships module or its MCP tools.
-- Admin and Account Manager access is preserved via is_sales_writer();
-- Partner users retain access to activity rows linked to their own partner key.

DROP POLICY IF EXISTS mcp_workspace_records_select ON public.mcp_workspace_records;

CREATE POLICY mcp_workspace_records_select
ON public.mcp_workspace_records
FOR SELECT TO authenticated
USING (
  (
    (SELECT public.is_internal())
    AND (
      collection NOT IN (
        'leads','leadCustomFields','leadActivities','tasks','outreachLogs',
        'outreachChannels','channelStages','channelSequences','templates',
        'sequenceVersions','clients','partners','partnerActivities'
      )
      OR (SELECT public.is_sales_writer())
    )
    AND (
      collection NOT IN ('payments','invoices','referralCredits','referralLedger','proposals')
      OR (SELECT public.is_admin())
      OR (
        public.current_app_role() = 'account_manager'
        AND COALESCE((
          SELECT (p.permissions ->> 'canSeeRevenuePayments')::boolean
          FROM public.profiles AS p
          WHERE p.id = (SELECT auth.uid())
        ), false)
      )
    )
  )
  OR (
    public.current_app_role() = 'client'
    AND collection IN (
      'clients','projects','requests','files','meetings','tickets','portals',
      'monthlyReports','weeklySnapshots','clientSuggestions'
    )
    AND (
      record_id = (SELECT public.my_client_key())
      OR data ->> 'clientId' = (SELECT public.my_client_key())
    )
  )
  OR (
    public.current_app_role() = 'partner'
    AND (
      (collection = 'partners' AND record_id = (SELECT public.my_partner_key()))
      OR (collection = 'partnerActivities' AND data ->> 'partnerId' = (SELECT public.my_partner_key()))
      OR (collection = 'clients' AND data ->> 'sourcePartnerId' = (SELECT public.my_partner_key()))
    )
  )
);
