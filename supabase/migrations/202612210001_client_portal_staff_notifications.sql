-- Persist staff-only in-app alerts when an authenticated Client submits
-- a request response or creates a support ticket through the workspace record API.
-- The private trigger function does not grant Clients direct notification writes.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.notify_internal_on_client_portal_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_client_id text;
  v_client_name text;
  v_record_title text;
  v_title text;
  v_message text;
  v_notification_id text;
  v_created_at text;
  v_is_demo boolean := false;
begin
  -- Only an authenticated Client session may produce these internal alerts.
  if auth.uid() is null or public.current_app_role() <> 'client'::public.app_role then
    return new;
  end if;

  if TG_OP = 'INSERT' and NEW.collection = 'tickets' then
    v_client_id := NEW.data->>'clientId';
    if v_client_id is null or v_client_id <> public.my_client_key() then
      return new;
    end if;

    v_record_title := left(coalesce(nullif(btrim(NEW.data->>'title'), ''), 'Untitled ticket'), 120);
    v_title := 'New support ticket received';
    v_notification_id := 'notif_client_ticket_' || substr(md5(NEW.record_id), 1, 24);
    v_message := 'A client raised a ' ||
      lower(coalesce(nullif(NEW.data->>'type', ''), 'support')) ||
      ' ticket: "' || v_record_title || '".';

  elsif TG_OP = 'UPDATE'
    and NEW.collection = 'requests'
    and NEW.data->>'status' = 'Submitted'
    and OLD.data->>'status' is distinct from 'Submitted' then

    v_client_id := NEW.data->>'clientId';
    if v_client_id is null or v_client_id <> public.my_client_key() then
      return new;
    end if;

    v_record_title := left(coalesce(nullif(btrim(NEW.data->>'title'), ''), 'Untitled request'), 120);
    v_title := 'Client response received';
    v_notification_id := 'notif_client_request_' ||
      substr(md5(NEW.record_id || ':' || coalesce(NEW.data->>'submittedAt', NEW.updated_at::text)), 1, 24);
    v_message := 'A client submitted a response to "' || v_record_title || '".';

  else
    return new;
  end if;

  select nullif(btrim(r.data->>'businessName'), '')
    into v_client_name
  from public.mcp_workspace_records r
  where r.collection = 'clients'
    and r.record_id = v_client_id
  limit 1;

  if v_client_name is null then
    v_client_name := 'A client';
  end if;

  v_is_demo := coalesce(NEW.data->>'isDemo' = 'true', false);
  v_created_at := to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  insert into public.mcp_workspace_records (
    id, collection, record_id, data, created_at, updated_at, updated_by
  )
  values (
    'notifications:' || v_notification_id,
    'notifications',
    v_notification_id,
    jsonb_build_object(
      'id', v_notification_id,
      'recipientId', 'all',
      'title', v_title,
      'message', v_client_name || ' — ' || v_message,
      'read', false,
      'createdAt', v_created_at,
      'clientId', v_client_id,
      'isDemo', v_is_demo
    ),
    now(),
    now(),
    auth.uid()
  )
  on conflict (id) do nothing;

  return new;
end;
$function$;

-- Trigger functions are invoked by PostgreSQL, not through the Supabase Data API.
-- Keep direct EXECUTE and schema access unavailable to application roles.
revoke all on function private.notify_internal_on_client_portal_write() from public, anon, authenticated;

create trigger mcp_workspace_records_client_staff_notifications
after insert or update on public.mcp_workspace_records
for each row
execute function private.notify_internal_on_client_portal_write();
