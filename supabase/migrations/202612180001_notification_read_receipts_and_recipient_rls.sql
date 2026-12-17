-- Keep notification read state private to the user who reads it.
create table if not exists public.notification_read_receipts (
  notification_id text not null,
  reader_user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, reader_user_id)
);

alter table public.notification_read_receipts enable row level security;

grant select, insert, update on table public.notification_read_receipts to authenticated;

drop policy if exists notification_read_receipts_select_own on public.notification_read_receipts;
create policy notification_read_receipts_select_own
  on public.notification_read_receipts
  for select
  to authenticated
  using (reader_user_id = (select auth.uid()));

drop policy if exists notification_read_receipts_insert_own on public.notification_read_receipts;
create policy notification_read_receipts_insert_own
  on public.notification_read_receipts
  for insert
  to authenticated
  with check (reader_user_id = (select auth.uid()));

drop policy if exists notification_read_receipts_update_own on public.notification_read_receipts;
create policy notification_read_receipts_update_own
  on public.notification_read_receipts
  for update
  to authenticated
  using (reader_user_id = (select auth.uid()))
  with check (reader_user_id = (select auth.uid()));

-- Workspace notifications are stored in mcp_workspace_records for backward
-- compatibility. Add a restrictive SELECT policy so all existing permissive
-- workspace policies are also constrained by recipient and optional target role.
drop policy if exists mcp_workspace_records_notification_recipient_scope on public.mcp_workspace_records;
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
