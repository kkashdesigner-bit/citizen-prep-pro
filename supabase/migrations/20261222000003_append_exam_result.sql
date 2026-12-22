-- Append one exam result to profiles.exam_history in a single statement.
--
-- The client used to read exam_history, add the entry and write the whole
-- array back. Two tabs (or a retry) could drop or duplicate entries.
-- This function appends atomically and is idempotent per p_result_id: calling
-- it again with the same id changes nothing and returns false.
--
-- Client: supabase.rpc('append_exam_result', {
--   p_result_id: crypto.randomUUID(),   -- one id per finished exam, reuse it on retry
--   p_score, p_total, p_mode, p_category, p_class_id,
--   p_time_spent,            -- whole seconds (optional)
--   p_category_breakdown })  -- { "<category>": { correct, total } } (optional)
-- Returns true when appended, false when that id was already recorded.
-- The date and the pass flag are set here, not by the client: a result with a
-- class id (Parcours class quiz) passes at 70%, every other result at 80%.
-- Stored keys match the client's ExamResult: id, date, score, totalQuestions,
-- passed, mode, category, classId, timeSpent, categoryBreakdown.

CREATE OR REPLACE FUNCTION public.append_exam_result(
  p_result_id          uuid,
  p_score              integer,
  p_total              integer,
  p_mode               text    DEFAULT 'exam',
  p_category           text    DEFAULT NULL,
  p_class_id           text    DEFAULT NULL,
  p_time_spent         integer DEFAULT NULL,
  p_category_breakdown jsonb   DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  entry jsonb;
  breakdown jsonb;
  k text;
  v jsonb;
  n integer;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  -- Class quizzes can hold several hundred questions; the client caps at 9999.
  IF p_result_id IS NULL OR p_total IS NULL OR p_score IS NULL
     OR p_total < 1 OR p_total > 10000 OR p_score < 0 OR p_score > p_total
     OR (p_time_spent IS NOT NULL AND (p_time_spent < 0 OR p_time_spent > 86400)) THEN
    RAISE EXCEPTION 'invalid exam result' USING ERRCODE = '22023';
  END IF;

  -- categoryBreakdown: rebuilt from validated integers only.
  IF p_category_breakdown IS NOT NULL THEN
    IF jsonb_typeof(p_category_breakdown) <> 'object'
       OR pg_column_size(p_category_breakdown) > 4096
       OR (SELECT count(*) FROM jsonb_object_keys(p_category_breakdown)) > 20 THEN
      RAISE EXCEPTION 'invalid exam result' USING ERRCODE = '22023';
    END IF;
    breakdown := '{}'::jsonb;
    FOR k, v IN SELECT * FROM jsonb_each(p_category_breakdown) LOOP
      IF length(k) = 0 OR length(k) > 120 OR jsonb_typeof(v) <> 'object'
         OR jsonb_typeof(v->'correct') <> 'number' OR jsonb_typeof(v->'total') <> 'number'
         OR (v->>'correct') !~ '^\d+$' OR (v->>'total') !~ '^\d+$'
         OR (v->>'correct')::numeric > (v->>'total')::numeric
         OR (v->>'total')::numeric > p_total THEN
        RAISE EXCEPTION 'invalid exam result' USING ERRCODE = '22023';
      END IF;
      breakdown := breakdown || jsonb_build_object(k,
        jsonb_build_object('correct', (v->>'correct')::int, 'total', (v->>'total')::int));
    END LOOP;
  END IF;

  entry := jsonb_strip_nulls(jsonb_build_object(
    'id',                p_result_id,
    'date',              to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'score',             p_score,
    'totalQuestions',    p_total,
    -- Parcours class quizzes pass at 70% (as the client's class progress does); everything else at 80%.
    'passed',            p_score::numeric / p_total >= CASE WHEN nullif(btrim(p_class_id), '') IS NOT NULL THEN 0.7 ELSE 0.8 END,
    'mode',              left(coalesce(nullif(btrim(p_mode), ''), 'exam'), 32),
    'category',          left(nullif(btrim(p_category), ''), 120),
    'classId',           left(nullif(btrim(p_class_id), ''), 64),
    'timeSpent',         p_time_spent,
    'categoryBreakdown', breakdown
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

REVOKE ALL ON FUNCTION public.append_exam_result(uuid, integer, integer, text, text, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_exam_result(uuid, integer, integer, text, text, text, integer, jsonb) TO authenticated;
