-- Apply after student_exam_list_migration.sql and the grading migrations.
-- Students cannot read exams directly. Limit privileged reads to the same
-- roster as get_student_exam_list, with metadata for at most 20 candidates.
CREATE SCHEMA IF NOT EXISTS dashboard_internal;
REVOKE ALL ON SCHEMA dashboard_internal FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA dashboard_internal TO authenticated;

-- Compute once per exam version, including edits to the questions.
CREATE OR REPLACE FUNCTION dashboard_internal.needs_manual(items jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $manual$
  SELECT EXISTS (
    SELECT 1 FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END
    ) AS q WHERE COALESCE(q->>'type', '') NOT IN ('', 'mcq', 'true_false')
  );
$manual$;

REVOKE ALL ON FUNCTION dashboard_internal.needs_manual(jsonb) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA dashboard_internal TO service_role;
GRANT EXECUTE ON FUNCTION dashboard_internal.needs_manual(jsonb) TO authenticated, service_role;

ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS dashboard_manual boolean
  GENERATED ALWAYS AS (dashboard_internal.needs_manual(questions)) STORED;

CREATE OR REPLACE FUNCTION dashboard_internal.exam_summary(candidate_ids uuid[])
RETURNS TABLE(total bigint, id uuid, title text, type text, has_manual_questions boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $summary$
  WITH viewer AS MATERIALIZED (
    SELECT u.id, u.tenant_id FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'student' AND u.is_active
  ), eligible AS MATERIALIZED (
    SELECT e.id
    FROM viewer v JOIN public.exams e ON e.tenant_id = v.tenant_id
    LEFT JOIN public.groups g ON g.id = e.group_id
    WHERE e.is_published AND e.deleted_at IS NULL
      AND (e.group_id IS NULL OR (g.is_active AND g.deleted_at IS NULL))
      AND (e.assigned_student_id IS NULL OR e.assigned_student_id = v.id)
      AND (e.group_id IN (SELECT gs.group_id FROM public.group_students gs
                          WHERE gs.student_id = (SELECT id FROM viewer))
        OR e.course_id IN (SELECT ce.course_id FROM public.course_enrollments ce
                           WHERE ce.student_id = (SELECT id FROM viewer)))
  ), candidates AS MATERIALIZED (
    SELECT e.id, e.title, e.type, e.dashboard_manual
    FROM eligible a JOIN public.exams e ON e.id = a.id
    WHERE a.id IN (SELECT unnest(candidate_ids) LIMIT 20)
  )
  SELECT counts.total, c.id, c.title, COALESCE(c.type, 'exam'),
    c.dashboard_manual
  FROM (SELECT count(*) AS total FROM eligible) counts
  LEFT JOIN candidates c ON true;
$summary$;

REVOKE ALL ON FUNCTION dashboard_internal.exam_summary(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION dashboard_internal.exam_summary(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_student_dashboard_summary()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  uid_student uuid := auth.uid();
  institution uuid := public.current_tenant_id();
BEGIN
  IF uid_student IS NULL OR institution IS NULL OR public.current_user_role() IS DISTINCT FROM 'student' THEN
    RETURN NULL;
  END IF;

  RETURN (
    WITH lessons AS (
      SELECT l.id, l.title, l.created_at, g.name AS group_name, count(*) OVER () AS total
      FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      WHERE l.is_published AND l.deleted_at IS NULL AND l.tenant_id = institution
        AND g.tenant_id = institution AND g.is_active AND g.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM public.group_students gs
                    WHERE gs.student_id = uid_student AND gs.group_id = g.id)
      ORDER BY l.created_at DESC, l.id
      LIMIT 5
    ), recent AS (
      SELECT s.id, s.exam_id, s.score, s.max_score, s.grading_status, s.submitted_at
      FROM public.exam_submissions s
      WHERE s.student_id = uid_student AND s.tenant_id = institution AND s.score IS NOT NULL
      ORDER BY s.submitted_at DESC, s.id
      LIMIT 20
    ), exams AS MATERIALIZED (
      SELECT e.total, e.id, e.title, e.type, e.has_manual_questions
      FROM dashboard_internal.exam_summary(ARRAY(SELECT exam_id FROM recent)) e
    ), visible AS (
      SELECT r.*, e.title, e.type, e.has_manual_questions
      FROM recent r LEFT JOIN exams e ON e.id = r.exam_id
      WHERE r.grading_status = 'published'
         OR (e.type = 'exam' AND e.has_manual_questions IS FALSE)
      ORDER BY r.submitted_at DESC, r.id
      LIMIT 5
    )
    SELECT jsonb_build_object(
      'survey', (SELECT jsonb_build_object('id', s.id, 'title', s.title, 'groupName', g.name)
                 FROM public.surveys s
                 JOIN public.groups g ON g.id = s.group_id
                 JOIN public.group_students gs ON gs.group_id = g.id AND gs.student_id = uid_student
                 WHERE s.tenant_id = institution AND g.tenant_id = institution
                   AND s.is_open AND g.is_active AND g.deleted_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM public.survey_responses sr
                                   WHERE sr.survey_id = s.id AND sr.student_id = uid_student)
                 ORDER BY s.created_at, s.id LIMIT 1),
      'announcements', COALESCE((SELECT jsonb_agg(to_jsonb(a) - 'ordinality' ORDER BY a.ordinality)
        FROM public.get_student_announcements() WITH ORDINALITY a), '[]'::jsonb),
      'exams', (SELECT max(total) FROM exams),
      'submissions', (SELECT count(*) FROM public.exam_submissions s
                      WHERE s.student_id = uid_student AND s.tenant_id = institution),
      'lessonCount', COALESCE((SELECT max(total) FROM lessons), 0),
      'lessons', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'title', title, 'created_at', created_at, 'groups', jsonb_build_object('name', group_name)
      ) ORDER BY created_at DESC, id) FROM lessons), '[]'::jsonb),
      'grades', COALESCE((SELECT jsonb_agg(to_jsonb(v) - 'submitted_at'
        ORDER BY v.submitted_at DESC, v.id) FROM visible v), '[]'::jsonb)
    )
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.get_student_dashboard_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_dashboard_summary() TO authenticated;
