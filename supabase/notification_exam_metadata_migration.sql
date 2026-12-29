-- Apply after student_dashboard_summary_migration.sql. Roll back by restoring
-- only get_my_notifications from archived_groups_student_surfaces_migration.sql
-- before dropping dashboard_internal.bell_exams(uuid[]).
-- Keep the same roster checks for both branches. Candidate IDs never grant access.
CREATE OR REPLACE FUNCTION dashboard_internal.bell_exams(candidate_ids uuid[])
RETURNS TABLE(id uuid, title text, created_at timestamptz, type text, has_manual_questions boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $bell$
  WITH viewer AS MATERIALIZED (
    SELECT u.id, u.tenant_id FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'student' AND u.is_active
  ), eligible AS NOT MATERIALIZED (
    SELECT e.id, e.created_at
    FROM viewer v JOIN public.exams e ON e.tenant_id = v.tenant_id
    LEFT JOIN public.groups g ON g.id = e.group_id
    WHERE e.is_published AND e.deleted_at IS NULL
      AND (e.group_id IS NULL OR (g.is_active AND g.deleted_at IS NULL))
      AND (e.assigned_student_id IS NULL OR e.assigned_student_id = v.id)
      AND (e.group_id IN (SELECT gs.group_id FROM public.group_students gs
                          WHERE gs.student_id = (SELECT id FROM viewer))
        OR e.course_id IN (SELECT ce.course_id FROM public.course_enrollments ce
                           WHERE ce.student_id = (SELECT id FROM viewer)))
  ), wanted AS (
    (SELECT a.id FROM eligible a ORDER BY a.created_at DESC, a.id LIMIT 8)
    UNION
    SELECT a.id FROM eligible a WHERE a.id IN (SELECT unnest(candidate_ids) LIMIT 20)
  )
  SELECT e.id, e.title, e.created_at, COALESCE(e.type, 'exam'), e.dashboard_manual
  FROM wanted w JOIN public.exams e ON e.id = w.id;
$bell$;

REVOKE ALL ON FUNCTION dashboard_internal.bell_exams(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION dashboard_internal.bell_exams(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_notifications()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid    uuid := (SELECT auth.uid());
  v_role   text := (SELECT public.current_user_role());
  v_tenant uuid := (SELECT public.current_tenant_id());
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  IF v_role = 'student' THEN
    RETURN (
      WITH lessons AS (
        SELECT les.id, les.title, les.created_at, gr.name AS group_name,
               row_number() OVER (ORDER BY les.created_at DESC) AS ord
        FROM public.lessons les
        JOIN public.groups gr ON gr.id = les.group_id AND gr.is_active = true
        WHERE les.group_id IN (SELECT gs.group_id FROM public.group_students gs WHERE gs.student_id = v_uid)
          AND les.is_published = true AND les.deleted_at IS NULL
        ORDER BY les.created_at DESC
        LIMIT 8
      ),
      grades AS MATERIALIZED (
        SELECT s.id, s.exam_id, s.score, s.max_score, s.submitted_at, s.grading_status,
               row_number() OVER (ORDER BY s.submitted_at DESC) AS ord
        FROM public.exam_submissions s
        WHERE s.student_id = v_uid AND s.score IS NOT NULL
        ORDER BY s.submitted_at DESC
        LIMIT 20
      ),
      list AS MATERIALIZED (
        SELECT l.*, row_number() OVER (ORDER BY l.created_at DESC, l.id) AS ord
        FROM dashboard_internal.bell_exams(ARRAY(SELECT exam_id FROM grades)) l
      )
      SELECT jsonb_build_object(
        'lessons', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'title', title, 'created_at', created_at, 'group_name', group_name) ORDER BY ord) FROM lessons), '[]'::jsonb),
        'exams', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'title', title, 'created_at', created_at) ORDER BY ord)
                            FROM (SELECT * FROM list ORDER BY ord LIMIT 8) first8), '[]'::jsonb),
        'grades', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'id', g.id, 'exam_id', g.exam_id, 'score', g.score, 'max_score', g.max_score,
                    'submitted_at', g.submitted_at, 'grading_status', g.grading_status,
                    'exam_listed', l.id IS NOT NULL, 'exam_title', l.title, 'exam_type', l.type,
                    'exam_has_manual_questions', l.has_manual_questions) ORDER BY g.ord)
                  FROM grades g LEFT JOIN list l ON l.id = g.exam_id), '[]'::jsonb)
      )
    );
  END IF;

  IF v_role = 'teacher' THEN
    RETURN (
      WITH recent AS (
        -- Submissions to the teacher's live exams, joined in the database (no exam-id list).
        SELECT s.id, s.exam_id, s.submitted_at, u.full_name AS student_name, e.title AS exam_title, e.type AS exam_type,
               row_number() OVER (ORDER BY s.submitted_at DESC) AS ord
        FROM public.exam_submissions s
        JOIN public.exams e ON e.id = s.exam_id
        LEFT JOIN public.users u ON u.id = s.student_id
        WHERE e.teacher_id = v_uid AND e.deleted_at IS NULL
        ORDER BY s.submitted_at DESC
        LIMIT 15
      )
      SELECT jsonb_build_object(
        'submissions', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'exam_id', exam_id, 'submitted_at', submitted_at,
                         'student_name', student_name, 'exam_title', exam_title, 'exam_type', exam_type) ORDER BY ord) FROM recent), '[]'::jsonb)
      )
    );
  END IF;

  IF v_role = 'university_admin' THEN
    RETURN (
      WITH people AS (
        SELECT u.id, u.full_name, u.role, u.created_at, row_number() OVER (ORDER BY u.created_at DESC) AS ord
        FROM public.users u
        WHERE u.tenant_id = v_tenant AND u.role IN ('teacher', 'student')
        ORDER BY u.created_at DESC
        LIMIT 15
      ),
      alerts AS (
        SELECT a.id, a.level, a.metric, a.created_at, t.name AS tenant_name, t.ai_alert_threshold_pct,
               row_number() OVER (ORDER BY a.created_at DESC) AS ord
        FROM public.ai_usage_alerts a
        LEFT JOIN public.tenants t ON t.id = a.tenant_id
        ORDER BY a.created_at DESC
        LIMIT 6
      )
      SELECT jsonb_build_object(
        'users', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'role', role, 'created_at', created_at) ORDER BY ord) FROM people), '[]'::jsonb),
        'ai_alerts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'level', level, 'metric', metric, 'created_at', created_at,
                       'tenant_name', tenant_name, 'alert_threshold_pct', ai_alert_threshold_pct) ORDER BY ord) FROM alerts), '[]'::jsonb)
      )
    );
  END IF;

  IF v_role = 'super_admin' THEN
    RETURN (
      WITH msgs AS (
        SELECT m.id, m.name, m.message, m.created_at, m.is_read, row_number() OVER (ORDER BY m.created_at DESC) AS ord
        FROM public.contact_messages m
        ORDER BY m.created_at DESC
        LIMIT 10
      ),
      insts AS (
        SELECT t.id, t.name, t.created_at, row_number() OVER (ORDER BY t.created_at DESC) AS ord
        FROM public.tenants t
        ORDER BY t.created_at DESC
        LIMIT 8
      ),
      alerts AS (
        SELECT a.id, a.level, a.metric, a.created_at, t.name AS tenant_name, t.ai_alert_threshold_pct,
               row_number() OVER (ORDER BY a.created_at DESC) AS ord
        FROM public.ai_usage_alerts a
        LEFT JOIN public.tenants t ON t.id = a.tenant_id
        ORDER BY a.created_at DESC
        LIMIT 6
      )
      SELECT jsonb_build_object(
        'messages', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'message', message, 'created_at', created_at, 'is_read', is_read) ORDER BY ord) FROM msgs), '[]'::jsonb),
        'tenants', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'created_at', created_at) ORDER BY ord) FROM insts), '[]'::jsonb),
        'ai_alerts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'level', level, 'metric', metric, 'created_at', created_at,
                       'tenant_name', tenant_name, 'alert_threshold_pct', ai_alert_threshold_pct) ORDER BY ord) FROM alerts), '[]'::jsonb)
      )
    );
  END IF;

  RETURN '{}'::jsonb;
END
$fn$;

REVOKE ALL ON FUNCTION public.get_my_notifications() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_notifications() TO authenticated;
