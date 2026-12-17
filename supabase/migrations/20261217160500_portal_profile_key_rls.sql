-- Repair Client / Partner workspace scoping for text-based portal entity IDs.
-- Keep the legacy UUID helpers (my_client_id / my_partner_id) unchanged because
-- relational tables such as public.clients and public.client_portals still use UUID IDs.

CREATE OR REPLACE FUNCTION public.my_client_key()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(NULLIF(p.client_id, ''), p.target_entity_id::text)
  FROM public.profiles AS p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active
    AND p.role = 'client'
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.my_partner_key()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(NULLIF(p.partner_id, ''), p.target_entity_id::text)
  FROM public.profiles AS p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active
    AND p.role = 'partner'
  LIMIT 1;
$function$;

-- These SECURITY DEFINER helpers expose only the caller's own linked entity key.
REVOKE ALL ON FUNCTION public.my_client_key() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_partner_key() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_client_key() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_partner_key() TO authenticated;

-- Preserve the existing role, collection, and finance restrictions while using
-- the text-based profile link for workspace record IDs.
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
        'sequenceVersions','clients','partners'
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

DROP POLICY IF EXISTS mcp_workspace_records_insert ON public.mcp_workspace_records;
CREATE POLICY mcp_workspace_records_insert
ON public.mcp_workspace_records
FOR INSERT TO authenticated
WITH CHECK (
  (SELECT public.is_admin())
  OR (
    public.current_app_role() = 'account_manager'
    AND (
      collection NOT IN ('payments','invoices','referralCredits','referralLedger','proposals')
      OR COALESCE((
        SELECT (p.permissions ->> 'canSeeRevenuePayments')::boolean
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
      ), false)
    )
  )
  OR (
    public.current_app_role() = 'developer'
    AND collection IN (
      'websiteTemplates','templateSources','websiteProjects','demoSites',
      'demoPins','revealTokens','customVersions'
    )
  )
  OR (
    public.current_app_role() = 'client'
    AND collection IN ('requests','tickets')
    AND data ->> 'clientId' = (SELECT public.my_client_key())
  )
);

DROP POLICY IF EXISTS mcp_workspace_records_update ON public.mcp_workspace_records;
CREATE POLICY mcp_workspace_records_update
ON public.mcp_workspace_records
FOR UPDATE TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    public.current_app_role() = 'account_manager'
    AND (
      collection NOT IN ('payments','invoices','referralCredits','referralLedger','proposals')
      OR COALESCE((
        SELECT (p.permissions ->> 'canSeeRevenuePayments')::boolean
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
      ), false)
    )
  )
  OR (
    public.current_app_role() = 'developer'
    AND collection IN (
      'websiteTemplates','templateSources','websiteProjects','demoSites',
      'demoPins','revealTokens','customVersions'
    )
  )
  OR (
    public.current_app_role() = 'client'
    AND collection IN ('requests','tickets')
    AND data ->> 'clientId' = (SELECT public.my_client_key())
  )
)
WITH CHECK (
  (SELECT public.is_admin())
  OR (
    public.current_app_role() = 'account_manager'
    AND (
      collection NOT IN ('payments','invoices','referralCredits','referralLedger','proposals')
      OR COALESCE((
        SELECT (p.permissions ->> 'canSeeRevenuePayments')::boolean
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
      ), false)
    )
  )
  OR (
    public.current_app_role() = 'developer'
    AND collection IN (
      'websiteTemplates','templateSources','websiteProjects','demoSites',
      'demoPins','revealTokens','customVersions'
    )
  )
  OR (
    public.current_app_role() = 'client'
    AND collection IN ('requests','tickets')
    AND data ->> 'clientId' = (SELECT public.my_client_key())
  )
);
