-- Parcours: class metadata stays public; the lesson content and the class's
-- question list are readable for classes 1-4 (free tier) or with paid access.
--
-- Client impact: classes can no longer be read with select('*') — select the
-- metadata columns explicitly and fetch the lesson text with
-- rpc('get_class_content', { p_class_id }), which returns NULL when locked.

REVOKE ALL ON public.classes FROM anon, authenticated;
GRANT SELECT (id, path_id, class_number, title, description, estimated_minutes, created_at)
  ON public.classes TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_class_content(p_class_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.content
    FROM public.classes c
   WHERE c.id = p_class_id
     AND (c.class_number <= 4 OR public.has_paid_access());
$$;
REVOKE ALL ON FUNCTION public.get_class_content(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_class_content(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS "Anyone can read class_questions" ON public.class_questions;
DROP POLICY IF EXISTS "Read questions of open classes" ON public.class_questions;
CREATE POLICY "Read questions of open classes" ON public.class_questions
  FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.classes c
     WHERE c.id = class_questions.class_id
       AND (c.class_number <= 4 OR public.has_paid_access())
  ));

REVOKE ALL ON public.class_questions FROM anon, authenticated;
GRANT SELECT ON public.class_questions TO anon, authenticated;
