-- Permit a Client profile to read only notification rows addressed to its linked client entity.
-- This is a separate permissive policy because the existing workspace SELECT policy
-- intentionally excludes notifications for non-internal portal roles.

drop policy if exists mcp_workspace_records_client_notifications_select
  on public.mcp_workspace_records;

create policy mcp_workspace_records_client_notifications_select
  on public.mcp_workspace_records
  for select
  to authenticated
  using (
    (select current_app_role()) = 'client'
    and collection = 'notifications'
    and data ->> 'recipientId' = (select my_client_key())
  );

-- Keep the restrictive policy as the final recipient/role boundary for every
-- permissive SELECT policy, including the new client-only policy above.
drop policy if exists mcp_workspace_records_notification_recipient_scope
  on public.mcp_workspace_records;

create policy mcp_workspace_records_notification_recipient_scope
  on public.mcp_workspace_records
  as restrictive
  for select
  to authenticated
  using (
    collection <> 'notifications'
    or (
      (
        data ->> 'recipientId' = 'all'
        or data ->> 'recipientId' = (select my_member_id())::text
        or (
          (select current_app_role()) = 'client'
          and data ->> 'recipientId' = (select my_client_key())
        )
        or (select is_admin())
      )
      and (
        coalesce(data ->> 'targetRole', '') = ''
        or replace(replace(lower(data ->> 'targetRole'), ' ', '_'), '-', '_') =
          lower((select current_app_role())::text)
        or (select is_admin())
      )
    )
  );
