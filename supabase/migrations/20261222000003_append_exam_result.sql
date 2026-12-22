-- Append one exam result to profiles.exam_history in a single statement.
--
-- The client used to read exam_history, add the entry and write the whole
-- array back. Two tabs (or a retry) could drop or duplicate entries.
-- This function appends atomically and is idempotent per p_result_id: calling
-- it again with the same id changes nothing and returns false.
--
-- Client: supabase.rpc('append_exam_result', {
--   p_result_id: crypto.randomUUID(),   -- one id per finished exam, reuse it on retry
--   p_score, p_total, p_mode, p_category, p_class_id })
-- Returns true when appended, false when that id was already recorded.
-- The date and the pass flag are set here, not by the client.

CREATE OR REPLACE FUNCTION public.append_exam_result(
  p_result_id uuid,
  p_score     integer,
  p_total     integer,
  p_mode      text DEFAULT 'exam',
  p_category  text DEFAULT NULL,
  p_class_id  text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  entry jsonb;
  n integer;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_result_id IS NULL OR p_total IS NULL OR p_score IS NULL
     OR p_total < 1 OR p_total > 200 OR p_score < 0 OR p_score > p_total THEN
    RAISE EXCEPTION 'invalid exam result' USING ERRCODE = '22023';
  END IF;

  entry := jsonb_strip_nulls(jsonb_build_object(
    'id',             p_result_id,
    'date',           to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'score',          p_score,
    'totalQuestions', p_total,
    'passed',         p_score::numeric / p_total >= 0.8,
    'mode',           left(coalesce(nullif(btrim(p_mode), ''), 'exam'), 32),
    'category',       left(nullif(btrim(p_category), ''), 120),
    'classId',        left(nullif(btrim(p_class_id), ''), 64)
  ));

  -- One row lock, one write: concurrent calls queue on the row and each sees
  -- the other's append, so the containment check stops duplicates.
  UPDATE public.profiles p
     SET exam_history = CASE WHEN jsonb_typeof(p.exam_history) = 'array'
                             THEN p.exam_history ELSE '[]'::jsonb END || jsonb_build_array(entry)
   WHERE p.id = uid
     AND NOT (CASE WHEN jsonb_typeof(p.exam_history) = 'array' THEN p.exam_history ELSE '[]'::jsonb END
              @> jsonb_build_array(jsonb_build_object('id', p_result_id)));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.append_exam_result(uuid, integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_exam_result(uuid, integer, integer, text, text, text) TO authenticated;
