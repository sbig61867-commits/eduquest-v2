-- Student exam page only. Existing list consumers retain their own contract.
CREATE OR REPLACE FUNCTION public.get_student_exam_cards(page_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $cards$
  SELECT coalesce(jsonb_agg(card ORDER BY created_at DESC, id), '[]'::jsonb)
  FROM (
    SELECT e.id, e.created_at,
      jsonb_build_object(
        'id', e.id, 'title', e.title, 'type', coalesce(e.type, 'exam'),
        'duration_minutes', e.duration_minutes, 'assigned_student_id', e.assigned_student_id,
        'group_name', g.name, 'course_title', c.title,
        'state', CASE WHEN s.id IS NULL OR s.status = 'in_progress' THEN 'available'
                      WHEN r.exam_id IS NOT NULL THEN 'retake' ELSE 'completed' END
      ) || CASE WHEN s.id IS NULL OR s.status = 'in_progress' OR r.exam_id IS NOT NULL THEN
        jsonb_build_object('instructions', e.instructions, 'attachments', e.attachments,
          'ends_at', e.ends_at, 'proctoring_enabled', e.proctoring_enabled,
          'question_count', CASE WHEN jsonb_typeof(e.questions) = 'array'
                                 THEN jsonb_array_length(e.questions) ELSE 0 END)
      WHEN s.grading_status = 'published' THEN
        jsonb_build_object('grading_status', 'published', 'score', s.score,
                           'max_score', s.max_score, 'teacher_comment', s.teacher_comment)
      ELSE jsonb_build_object('grading_status', 'pending') END AS card
    FROM public.users u
    JOIN public.exams e ON e.tenant_id = u.tenant_id
    LEFT JOIN public.groups g ON g.id = e.group_id AND g.tenant_id = u.tenant_id
    LEFT JOIN public.courses c ON c.id = e.course_id AND c.tenant_id = u.tenant_id
    LEFT JOIN public.exam_submissions s ON s.exam_id = e.id AND s.student_id = u.id
    LEFT JOIN public.exam_retake_permissions r ON r.exam_id = e.id AND r.student_id = u.id AND r.tenant_id = u.tenant_id
    WHERE u.id = auth.uid() AND u.is_active AND u.role = 'student'
      AND u.tenant_id = public.current_tenant_id()
      AND (s.id IS NULL OR s.tenant_id = u.tenant_id)
      AND e.is_published AND e.deleted_at IS NULL
      AND (e.assigned_student_id IS NULL OR e.assigned_student_id = u.id)
      AND (e.group_id IS NULL OR (g.is_active AND g.deleted_at IS NULL))
      AND (EXISTS (SELECT 1 FROM public.group_students gs WHERE gs.group_id = g.id AND gs.student_id = u.id)
        OR EXISTS (SELECT 1 FROM public.course_enrollments ce WHERE ce.course_id = c.id AND ce.student_id = u.id))
    ORDER BY e.created_at DESC, e.id
    LIMIT 101 OFFSET greatest(page_offset, 0)
  ) visible;
$cards$;
REVOKE ALL ON FUNCTION public.get_student_exam_cards(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_exam_cards(integer) TO authenticated;
