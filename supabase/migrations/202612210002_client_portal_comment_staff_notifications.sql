-- Extend internal staff notifications to Client comments on existing requests
-- and support tickets. Client notification write access remains denied.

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
  v_new_comments jsonb;
  v_new_comment jsonb;
  v_old_count integer := 0;
  v_new_count integer := 0;
  v_idx integer;
  v_comment_id text;
  v_event_prefix text;
begin
  if auth.uid() is null or public.current_app_role() <> 'client'::public.app_role then
    return new;
  end if;

  if NEW.collection not in ('requests', 'tickets') then
    return new;
  end if;

  v_client_id := NEW.data->>'clientId';
  if v_client_id is null or v_client_id <> public.my_client_key() then
    return new;
  end if;

  v_record_title := left(
    coalesce(
      nullif(btrim(NEW.data->>'title'), ''),
      case when NEW.collection = 'tickets' then 'Untitled ticket' else 'Untitled request' end
    ),
    120
  );

  v_is_demo := coalesce(NEW.data->>'isDemo' = 'true', false);
  v_new_comments := case
    when jsonb_typeof(NEW.data->'comments') = 'array' then NEW.data->'comments'
    else '[]'::jsonb
  end;
  v_new_count := jsonb_array_length(v_new_comments);

  if TG_OP = 'INSERT' and NEW.collection = 'tickets' then
    v_title := 'New support ticket received';
    v_notification_id := 'notif_client_ticket_' || substr(md5(NEW.record_id), 1, 24);
    v_message := 'A client raised a ' ||
      lower(coalesce(nullif(NEW.data->>'type', ''), 'support')) ||
      ' ticket: "' || v_record_title || '".';

    perform private._insert_client_staff_notification(
      v_notification_id, v_title, v_message, v_client_id, v_is_demo
    );
    return new;
  end if;

  if TG_OP = 'UPDATE' and NEW.collection = 'requests' then
    -- The initial formal response uses the Submitted transition.
    if NEW.data->>'status' = 'Submitted'
      and OLD.data->>'status' is distinct from 'Submitted' then

      v_title := 'Client response received';
      v_notification_id := 'notif_client_request_submit_' ||
        substr(md5(
          NEW.record_id || ':' ||
          coalesce(NEW.data->>'submittedAt', NEW.updated_at::text)
        ), 1, 24);
      v_message := 'A client submitted a response to "' || v_record_title || '".';

      perform private._insert_client_staff_notification(
        v_notification_id, v_title, v_message, v_client_id, v_is_demo
      );
      return new;
    end if;
  end if;

  if TG_OP = 'UPDATE' then
    v_old_count := case
      when jsonb_typeof(OLD.data->'comments') = 'array'
        then jsonb_array_length(OLD.data->'comments')
      else 0
    end;

    if v_new_count > v_old_count then
      for v_idx in v_old_count..(v_new_count - 1) loop
        v_new_comment := v_new_comments->v_idx;

        -- Only notify on newly appended, visible Client-authored comments.
        if lower(coalesce(v_new_comment->>'authorRole', '')) = 'client'
          and coalesce((v_new_comment->>'isInternalOnly')::boolean, false) = false then

          v_comment_id := coalesce(
            nullif(v_new_comment->>'id', ''),
            NEW.updated_at::text || ':' || v_idx::text
          );

          if NEW.collection = 'requests' then
            v_title := 'Client replied to a request';
            v_event_prefix := 'notif_client_request_comment_';
          else
            v_title := 'Client replied to a support ticket';
            v_event_prefix := 'notif_client_ticket_comment_';
          end if;

          v_notification_id := v_event_prefix ||
            substr(md5(NEW.record_id || ':' || v_comment_id), 1, 24);
          v_message := case
            when NEW.collection = 'requests'
              then 'A client commented on "' || v_record_title || '".'
            else 'A client replied to "' || v_record_title || '".'
          end;

          perform private._insert_client_staff_notification(
            v_notification_id, v_title, v_message, v_client_id, v_is_demo
          );
        end if;
      end loop;
    end if;
  end if;

  return new;
end;
$function$;

-- Internal helper is kept in the non-exposed private schema and cannot be called
-- through the Data API by anon/authenticated users.
create or replace function private._insert_client_staff_notification(
  p_notification_id text,
  p_title text,
  p_message text,
  p_client_id text,
  p_is_demo boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_client_name text;
  v_created_at text;
begin
  select nullif(btrim(r.data->>'businessName'), '')
    into v_client_name
  from public.mcp_workspace_records r
  where r.collection = 'clients'
    and r.record_id = p_client_id
  limit 1;

  if v_client_name is null then
    v_client_name := 'A client';
  end if;

  v_created_at := to_char(
    clock_timestamp() at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
  );

  insert into public.mcp_workspace_records (
    id, collection, record_id, data, created_at, updated_at, updated_by
  )
  values (
    'notifications:' || p_notification_id,
    'notifications',
    p_notification_id,
    jsonb_build_object(
      'id', p_notification_id,
      'recipientId', 'all',
      'title', p_title,
      'message', v_client_name || ' — ' || p_message,
      'read', false,
      'createdAt', v_created_at,
      'clientId', p_client_id,
      'isDemo', p_is_demo
    ),
    now(),
    now(),
    auth.uid()
  )
  on conflict (id) do nothing;
end;
$function$;

revoke all on function private.notify_internal_on_client_portal_write() from public, anon, authenticated;
revoke all on function private._insert_client_staff_notification(text, text, text, text, boolean) from public, anon, authenticated;
