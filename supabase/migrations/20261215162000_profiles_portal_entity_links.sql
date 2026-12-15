-- Keep Client and Partner portal references as text because workspace entity IDs
-- are application-generated strings (e.g. client_<id> / partner_<id>), not UUIDs.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS client_id text,
  ADD COLUMN IF NOT EXISTS partner_id text;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_client_id_unique
  ON public.profiles (client_id)
  WHERE client_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_partner_id_unique
  ON public.profiles (partner_id)
  WHERE partner_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'profiles_single_portal_entity_link'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_single_portal_entity_link
      CHECK (client_id IS NULL OR partner_id IS NULL);
  END IF;
END
$$;
