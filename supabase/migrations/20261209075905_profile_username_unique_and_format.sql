-- Unified migration: normalize existing usernames, add case-insensitive uniqueness
-- & format check on public.profiles.username, and update handle_new_user().

-- 1. Normalize existing usernames so index & format check succeed cleanly
UPDATE public.profiles
SET username = left(
  COALESCE(
    NULLIF(trim(both '_' from regexp_replace(lower(COALESCE(username, '')), '[^a-z0-9_]+', '_', 'g')), ''),
    'reader'
  ),
  22
) || '_' || substr(replace(id::text, '-', ''), 1, 6)
WHERE username IS NULL
   OR username !~ '^[a-z0-9_]{3,30}$'
   OR username <> lower(username);

-- Deduplicate any case-insensitive collisions that existed prior to normalization
WITH ranked AS (
  SELECT
    id,
    lower(username) AS norm_username,
    row_number() OVER (PARTITION BY lower(username) ORDER BY created_at ASC NULLS LAST, id ASC) AS rn
  FROM public.profiles
)
UPDATE public.profiles p
SET username = left(r.norm_username, 22) || '_' || substr(replace(p.id::text, '-', ''), 1, 6)
FROM ranked r
WHERE p.id = r.id
  AND r.rn > 1;

-- 2. Enforce case-insensitive uniqueness on username
CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_idx
  ON public.profiles (lower(username));

-- 3. Enforce valid format & length at the DB level
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_username_format_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_username_format_check
  CHECK (username ~ '^[a-z0-9_]{3,30}$');

-- 4. Personalized handle generation + OAuth metadata fallback + conflict safety
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  raw_source text;
  base_handle text;
  final_username text;
  resolved_name text;
  resolved_avatar text;
BEGIN
  raw_source := COALESCE(
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    NULLIF(NEW.raw_user_meta_data ->> 'name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''),
    'reader'
  );

  base_handle := regexp_replace(lower(raw_source), '[^a-z0-9_]+', '_', 'g');
  base_handle := trim(both '_' from base_handle);

  IF base_handle = '' THEN
    base_handle := 'reader';
  END IF;

  final_username := left(base_handle, 22) || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6);

  resolved_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'New Reader'
  );

  resolved_avatar := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'picture'), '')
  );

  INSERT INTO public.profiles (id, username, name, avatar_url)
  VALUES (
    NEW.id,
    final_username,
    resolved_name,
    resolved_avatar
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;