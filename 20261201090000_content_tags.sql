-- Deployment dependency: review_tags ownership policies below need an existing
-- public.reviews SELECT policy that lets authenticated owners see their own
-- rows. Confirm the deployed policy expression before applying this migration.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'reviews'
      AND cmd IN ('SELECT', 'ALL')
      AND ('authenticated' = ANY(roles) OR 'public' = ANY(roles))
  ) THEN
    RAISE EXCEPTION 'Review tagging requires an existing public.reviews SELECT policy; inspect and configure deployed review RLS before applying this migration.';
  END IF;
END;
$$;

CREATE TABLE public.review_tags (
  review_id UUID NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
  PRIMARY KEY (review_id, tag_id)
);

CREATE INDEX review_tags_tag_id_idx ON public.review_tags(tag_id);
ALTER TABLE public.review_tags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Review tags are readable with their reviews"
ON public.review_tags FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.reviews r
  WHERE r.id = review_id
    AND (r.status = 'published' OR r.user_id = auth.uid())
));

CREATE POLICY "Users can tag their own reviews"
ON public.review_tags FOR INSERT TO authenticated
WITH CHECK (EXISTS (
  SELECT 1 FROM public.reviews r
  WHERE r.id = review_id AND r.user_id = auth.uid()
));

CREATE POLICY "Users can remove tags from their own reviews"
ON public.review_tags FOR DELETE TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.reviews r
  WHERE r.id = review_id AND r.user_id = auth.uid()
));

CREATE POLICY "Authenticated users can create content tags"
ON public.tags FOR INSERT TO authenticated
WITH CHECK (category = 'content' AND NULLIF(BTRIM(name), '') IS NOT NULL AND NULLIF(BTRIM(slug), '') IS NOT NULL);
