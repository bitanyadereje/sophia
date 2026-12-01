CREATE TABLE public.review_tags (
  review_id UUID NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
  tag_id UUID NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
  PRIMARY KEY (review_id, tag_id)
);
CREATE INDEX idx_review_tags_tag_id ON public.review_tags(tag_id);
ALTER TABLE public.review_tags ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Review tags are publicly readable" ON public.review_tags
FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Users can tag their own reviews" ON public.review_tags
FOR INSERT TO authenticated WITH CHECK (EXISTS (
  SELECT 1 FROM public.reviews r WHERE r.id = review_id AND r.user_id = auth.uid()
));
CREATE POLICY "Users can remove tags from their own reviews" ON public.review_tags
FOR DELETE TO authenticated USING (EXISTS (
  SELECT 1 FROM public.reviews r WHERE r.id = review_id AND r.user_id = auth.uid()
));
CREATE POLICY "Users can create content tags" ON public.tags
FOR INSERT TO authenticated WITH CHECK (category = 'content');
