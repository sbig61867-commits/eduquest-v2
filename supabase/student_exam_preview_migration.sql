-- dashboard_manual is maintained by the notification metadata migration.
CREATE OR REPLACE FUNCTION public.get_student_exam_preview(requested_limit integer)
RETURNS TABLE(id uuid, title text, type text, is_published boolean, starts_at timestamptz,
  ends_at timestamptz, lesson_id uuid, has_manual_questions boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $preview$
  SELECT e.id, e.title, coalesce(e.type, 'exam'), e.is_published, e.starts_at,
         e.ends_at, e.lesson_id, e.dashboard_manual
  FROM public.users u JOIN public.exams e ON e.tenant_id = u.tenant_id
  LEFT JOIN public.groups g ON g.id = e.group_id AND g.tenant_id = u.tenant_id
  WHERE u.id = auth.uid() AND u.role = 'student' AND u.is_active
    AND u.tenant_id = public.current_tenant_id()
    AND e.is_published AND e.deleted_at IS NULL
    AND (e.group_id IS NULL OR (g.is_active AND g.deleted_at IS NULL))
    AND (e.assigned_student_id IS NULL OR e.assigned_student_id = u.id)
    AND (EXISTS (SELECT 1 FROM public.group_students gs WHERE gs.student_id = u.id AND gs.group_id = g.id)
      OR EXISTS (SELECT 1 FROM public.course_enrollments ce WHERE ce.student_id = u.id AND ce.course_id = e.course_id))
  ORDER BY e.created_at DESC, e.id
  LIMIT least(50, greatest(0, requested_limit));
$preview$;
REVOKE ALL ON FUNCTION public.get_student_exam_preview(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_exam_preview(integer) TO authenticated;
