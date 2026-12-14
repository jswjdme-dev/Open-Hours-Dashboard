-- Keep user-friendly word boundaries in generated public Website Studio slugs.
-- Existing preview rows are not changed; this only affects newly created links.
CREATE OR REPLACE FUNCTION public.create_website_preview(
  p_config jsonb,
  p_label text DEFAULT NULL::text,
  p_template_key text DEFAULT NULL::text,
  p_days integer DEFAULT 60,
  p_slug text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_token text;
  v_id uuid;
  v_expires timestamptz;
  v_base text;
  v_slug text;
  v_i integer := 1;
  v_reserved text[] := ARRAY[
    'admin', 'api', 'apply', 'preview', 'welcome', 'login', 'logout',
    'assets', 'static', 'public', 'favicon', 'robots', 'sitemap',
    'status', 'index', 'www', 'app', 'dashboard', 'portal'
  ];
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_admin() OR public.current_app_role() = 'account_manager') THEN
    RAISE EXCEPTION 'not allowed' USING errcode = '42501';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'p_days must be between 1 and 365';
  END IF;

  -- "RC Roofing" becomes "rc-roofing", not "rcroofing".
  v_base := trim(both '-' FROM left(
    regexp_replace(
      lower(coalesce(nullif(trim(p_slug), ''), p_label, '')),
      '[^a-z0-9]+',
      '-',
      'g'
    ),
    40
  ));

  IF char_length(v_base) < 3 THEN
    v_base := 'site' || substr(md5(random()::text), 1, 6);
  END IF;

  IF v_base = ANY (v_reserved) THEN
    v_base := v_base || '-site';
  END IF;

  v_expires := now() + make_interval(days => p_days);

  LOOP
    v_slug := CASE WHEN v_i = 1 THEN v_base ELSE v_base || '-' || v_i END;
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

    BEGIN
      INSERT INTO public.website_previews (
        token, slug, label, template_key, config, expires_at
      )
      VALUES (
        v_token, v_slug, p_label, p_template_key, coalesce(p_config, '{}'::jsonb), v_expires
      )
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      v_i := v_i + 1;
      IF v_i > 200 THEN
        RAISE EXCEPTION 'could not find a free slug';
      END IF;
    END;
  END LOOP;

  INSERT INTO public.audit_log (action, entity_type, entity_id, after_data)
  VALUES (
    'create',
    'website_preview',
    v_id::text,
    jsonb_build_object(
      'label', p_label,
      'template_key', p_template_key,
      'slug', v_slug,
      'expires_at', v_expires
    )
  );

  RETURN jsonb_build_object(
    'id', v_id,
    'token', v_token,
    'slug', v_slug,
    'expires_at', v_expires
  );
END;
$function$;
