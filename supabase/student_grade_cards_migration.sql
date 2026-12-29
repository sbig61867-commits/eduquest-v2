-- Requires dashboard_manual from the notification metadata migration.
CREATE OR REPLACE FUNCTION public.get_student_grade_cards(page_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $grades$
  WITH viewer AS (
    SELECT u.id, u.tenant_id FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'student' AND u.is_active
      AND u.tenant_id = public.current_tenant_id()
  ), visible AS MATERIALIZED (
    SELECT s.id, s.student_id, s.tenant_id, s.score, s.max_score, s.submitted_at,
           e.id AS listed_id, e.title, e.type, s.proctoring_events
    FROM viewer v JOIN public.exam_submissions s
      ON s.student_id = v.id AND s.tenant_id = v.tenant_id
    LEFT JOIN public.exams e ON e.id = s.exam_id AND e.tenant_id = v.tenant_id
      AND e.is_published AND e.deleted_at IS NULL
      AND (e.assigned_student_id IS NULL OR e.assigned_student_id = v.id)
      AND (e.group_id IS NULL OR EXISTS (SELECT 1 FROM public.groups g
        WHERE g.id = e.group_id AND g.tenant_id = v.tenant_id AND g.is_active AND g.deleted_at IS NULL))
      AND (EXISTS (SELECT 1 FROM public.group_students gs WHERE gs.group_id = e.group_id AND gs.student_id = v.id)
        OR EXISTS (SELECT 1 FROM public.course_enrollments ce WHERE ce.course_id = e.course_id AND ce.student_id = v.id))
    WHERE s.score IS NOT NULL AND s.status = 'submitted'
      AND (s.grading_status = 'published' OR
        (e.id IS NOT NULL AND coalesce(e.type, 'exam') = 'exam' AND e.dashboard_manual IS FALSE))
    ORDER BY s.submitted_at DESC, s.id
    LIMIT 101 OFFSET greatest(page_offset, 0)
  ), flags AS MATERIALIZED (
    SELECT v.*, EXISTS (
      SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v.proctoring_events) = 'array'
        THEN v.proctoring_events ELSE '[]'::jsonb END) ev
      WHERE ev->>'type' IN ('tab_switch','fullscreen_exit','face_not_detected','multiple_faces','looking_away',
        'audio_detected','speech_detected','suspicious_activity','camera_stopped','face_mismatch','spoof_detected')
    ) AS flagged FROM visible v
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'title', coalesce(f.title, '—'), 'homework', coalesce(f.type = 'homework', false),
    'submitted_at', f.submitted_at, 'score', f.score, 'flagged', f.flagged,
    'max', coalesce(f.max_score, CASE WHEN f.listed_id IS NOT NULL THEN (SELECT coalesce(sum(CASE WHEN jsonb_typeof(q->'points') = 'number'
      THEN (q->>'points')::numeric ELSE 0 END), 0) FROM public.exams x
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(x.questions) = 'array'
        THEN x.questions ELSE '[]'::jsonb END) q WHERE x.id = f.listed_id) END),
    'appeal', CASE WHEN f.flagged THEN (SELECT jsonb_build_object('id', a.id, 'status', a.status,
      'student_message', a.student_message, 'teacher_response', a.teacher_response,
      'created_at', a.created_at, 'resolved_at', a.resolved_at)
      FROM public.exam_appeals a WHERE a.submission_id = f.id AND a.student_id = f.student_id
        AND a.tenant_id = f.tenant_id ORDER BY (a.violation_type IS NULL) DESC, a.created_at DESC, a.id LIMIT 1) END
  ) ORDER BY f.submitted_at DESC, f.id), '[]'::jsonb) FROM flags f;
$grades$;
REVOKE ALL ON FUNCTION public.get_student_grade_cards(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_grade_cards(integer) TO authenticated;
