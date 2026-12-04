ALTER TABLE public.discussion_posts
  ADD COLUMN IF NOT EXISTS custom_tags text[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'discussion_posts_custom_tags_limit'
      AND conrelid = 'public.discussion_posts'::regclass
  ) THEN
    ALTER TABLE public.discussion_posts
      ADD CONSTRAINT discussion_posts_custom_tags_limit
      CHECK (coalesce(array_length(custom_tags, 1), 0) <= 3);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.normalize_discussion_custom_tags()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  raw_tag text;
  cleaned text;
  normalized text[] := '{}';
BEGIN
  FOREACH raw_tag IN ARRAY coalesce(NEW.custom_tags, '{}'::text[])
  LOOP
    cleaned := btrim(raw_tag);
    cleaned := regexp_replace(cleaned, '[^[:alnum:] -]', '', 'g');
    cleaned := regexp_replace(cleaned, '-+', '-', 'g');
    cleaned := regexp_replace(cleaned, '[[:space:]]+', ' ', 'g');
    cleaned := regexp_replace(cleaned, '^-+|-+$', '', 'g');
    cleaned := btrim(cleaned);

    IF char_length(cleaned) >= 2 THEN
      cleaned := initcap(cleaned);
      IF NOT EXISTS (
        SELECT 1
        FROM unnest(normalized) AS existing(tag)
        WHERE lower(existing.tag) = lower(cleaned)
      ) THEN
        normalized := array_append(normalized, cleaned);
      END IF;
    END IF;
  END LOOP;

  IF coalesce(array_length(normalized, 1), 0) > 3 THEN
    normalized := normalized[1:3];
  END IF;

  NEW.custom_tags := normalized;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS normalize_discussion_custom_tags_trigger ON public.discussion_posts;
CREATE TRIGGER normalize_discussion_custom_tags_trigger
BEFORE INSERT OR UPDATE OF custom_tags ON public.discussion_posts
FOR EACH ROW
EXECUTE FUNCTION public.normalize_discussion_custom_tags();

CREATE INDEX IF NOT EXISTS discussion_posts_custom_tags_gin_idx
ON public.discussion_posts USING GIN (custom_tags);
