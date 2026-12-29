-- Run against a migrated test database in an authenticated test user's session.
-- Repeat for two institutions, an empty account, archived membership, mixed
-- pending/published work, >20 submissions, and a teacher. No student data printed.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $check$
DECLARE
  student uuid := auth.uid();
  actual jsonb;
  expected jsonb;
  started timestamptz;
BEGIN
  IF current_user <> 'authenticated' OR student IS NULL THEN
    RAISE EXCEPTION 'An authenticated test session is required';
  END IF;
  IF has_function_privilege('anon', 'public.get_student_dashboard_summary()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_student_dashboard_summary()', 'EXECUTE')
     OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_student_dashboard_summary()'::regprocedure) THEN
    RAISE EXCEPTION 'Unexpected summary privileges';
  END IF;
  started := clock_timestamp();
  actual := public.get_student_dashboard_summary();
  RAISE NOTICE 'Summary duration % ms, payload % bytes',
    extract(epoch FROM clock_timestamp() - started) * 1000, octet_length(actual::text);
  IF public.current_user_role() IS DISTINCT FROM 'student' OR public.current_tenant_id() IS NULL THEN
    IF actual IS NOT NULL THEN RAISE EXCEPTION 'Unexpected summary for this role'; END IF;
    RETURN;
  END IF;

  -- Mirror the old reads with the same session and snapshot. Break timestamp
  -- ties by id to match the deterministic ordering of the new function.
  WITH membership AS (
    SELECT gs.group_id FROM public.group_students gs
    JOIN public.groups g ON g.id = gs.group_id
    WHERE gs.student_id = student AND g.is_active
  ), lessons AS (
    SELECT l.id, l.title, l.created_at, jsonb_build_object('name', g.name) AS groups
    FROM public.lessons l LEFT JOIN public.groups g ON g.id = l.group_id
    WHERE l.is_published AND l.group_id IN (SELECT group_id FROM membership)
  ), exams AS (
    SELECT id, title, type, has_manual_questions FROM public.get_student_exam_list()
  ), submissions AS (
    SELECT id, exam_id, score, max_score, grading_status, submitted_at
    FROM public.exam_submissions WHERE student_id = student
  ), candidates AS (
    SELECT * FROM submissions WHERE score IS NOT NULL ORDER BY submitted_at DESC, id LIMIT 20
  ), grades AS (
    SELECT s.*, e.title, e.type, e.has_manual_questions
    FROM candidates s LEFT JOIN exams e ON e.id = s.exam_id
    WHERE CASE WHEN s.grading_status = 'published' THEN true
               WHEN e.type IS NULL OR e.type = 'homework' THEN false
               ELSE NOT e.has_manual_questions END
    ORDER BY s.submitted_at DESC, s.id LIMIT 5
  )
  SELECT jsonb_build_object(
    'survey', (SELECT jsonb_build_object('id', s.id, 'title', s.title, 'groupName', g.name)
               FROM public.surveys s JOIN public.groups g ON g.id = s.group_id
               WHERE s.group_id IN (SELECT group_id FROM membership) AND s.is_open
                 AND NOT EXISTS (SELECT 1 FROM public.survey_responses sr
                                 WHERE sr.student_id = student AND sr.survey_id = s.id)
               ORDER BY s.created_at, s.id LIMIT 1),
    'announcements', (SELECT COALESCE(jsonb_agg(to_jsonb(a)), '[]'::jsonb)
                      FROM public.get_student_announcements() a),
    'exams', (SELECT count(*) FROM exams),
    'submissions', (SELECT count(*) FROM submissions),
    'lessonCount', (SELECT count(*) FROM lessons),
    'lessons', COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY created_at DESC, id)
      FROM (SELECT * FROM lessons ORDER BY created_at DESC, id LIMIT 5) l), '[]'::jsonb),
    'grades', COALESCE((SELECT jsonb_agg(to_jsonb(g) - 'submitted_at' ORDER BY submitted_at DESC, id)
      FROM grades g), '[]'::jsonb)
  ) INTO expected;
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Summary differs from original reads';
  END IF;
  RAISE NOTICE 'Dashboard comparison passed';
END;
$check$;
ROLLBACK;
