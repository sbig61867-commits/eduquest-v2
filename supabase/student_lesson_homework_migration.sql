-- Apply before deploying the student lessons page. One page has at most 50 lessons.
CREATE INDEX IF NOT EXISTS idx_exams_lesson_id ON public.exams(lesson_id);

CREATE OR REPLACE FUNCTION public.get_student_lesson_homework(lesson_ids uuid[], page_offset integer DEFAULT 0)
RETURNS TABLE(id uuid, lesson_id uuid, title text, ends_at timestamptz, submitted boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $homework$
  SELECT e.id, e.lesson_id, e.title, e.ends_at,
         EXISTS (SELECT 1 FROM public.exam_submissions s
                 WHERE s.student_id = u.id AND s.exam_id = e.id AND s.tenant_id = u.tenant_id)
  FROM public.users u
  JOIN public.lessons l ON l.tenant_id = u.tenant_id
  JOIN public.groups lg ON lg.id = l.group_id AND lg.tenant_id = u.tenant_id
  JOIN public.group_students m ON m.group_id = lg.id AND m.student_id = u.id
  JOIN public.exams e ON e.lesson_id = l.id AND e.tenant_id = u.tenant_id
  LEFT JOIN public.groups g ON g.id = e.group_id AND g.tenant_id = u.tenant_id
  WHERE u.id = auth.uid() AND u.role = 'student' AND u.is_active
    AND u.tenant_id = public.current_tenant_id()
    AND cardinality(lesson_ids) BETWEEN 1 AND 50 AND l.id = ANY(lesson_ids)
    AND l.is_published AND l.deleted_at IS NULL AND lg.is_active AND lg.deleted_at IS NULL
    AND e.type = 'homework' AND e.is_published AND e.deleted_at IS NULL
    AND (e.assigned_student_id IS NULL OR e.assigned_student_id = u.id)
    AND (e.group_id IS NULL OR (g.is_active AND g.deleted_at IS NULL))
    AND (EXISTS (SELECT 1 FROM public.group_students gs WHERE gs.student_id = u.id AND gs.group_id = e.group_id)
      OR EXISTS (SELECT 1 FROM public.course_enrollments ce WHERE ce.student_id = u.id AND ce.course_id = e.course_id))
  ORDER BY e.created_at DESC, e.id
  LIMIT 101 OFFSET greatest(page_offset, 0);
$homework$;

REVOKE ALL ON FUNCTION public.get_student_lesson_homework(uuid[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_lesson_homework(uuid[], integer) TO authenticated;
