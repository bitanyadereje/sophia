ALTER TABLE public.reading_paths ADD COLUMN rejection_reason TEXT;

DROP POLICY IF EXISTS "Admins can approve pending reading paths" ON public.reading_paths;
CREATE POLICY "Admins can review pending reading paths"
ON public.reading_paths FOR UPDATE TO authenticated
USING (status = 'pending' AND EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = auth.uid() AND actor.role = 'admin'))
WITH CHECK (
  status IN ('approved', 'rejected') AND reviewed_by = auth.uid() AND reviewed_at IS NOT NULL
  AND (status <> 'rejected' OR NULLIF(BTRIM(rejection_reason), '') IS NOT NULL)
  AND EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = auth.uid() AND actor.role = 'admin')
);
