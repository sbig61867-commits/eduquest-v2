export const dynamic = 'force-dynamic'

import { createClient, getAuthUser } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { StudentExamsClient } from './exams-client'
import { getExamPolicies } from '@/lib/settings'
import { withSignedAttachments } from '@/lib/exam-files'
import { loadExamCards, loadStudentExamList, loadExamStatuses } from '@/lib/data/student-exams'

export default async function StudentExamsPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const { open: openExamId } = await searchParams
  const supabase = await createClient()
  const user = await getAuthUser(supabase)
  if (!user) redirect('/login')

  // The student's exam list: only the exams they are enrolled in (group or
  // course), metadata only — no questions (PERFORMANCE_CONTRACT.md P3). The
  // questions reach the exam screen from /api/exam/start once an attempt
  // starts. Students have no direct SELECT on the exams table (see
  // exam_answer_leak_fix_migration.sql).
  const [cards, policies] = await Promise.all([loadExamCards(supabase), getExamPolicies(supabase)])
  async function legacyCards(studentId: string) {
    const [list, statuses] = await Promise.all([
      loadStudentExamList(supabase), loadExamStatuses(supabase, studentId),
    ])
    if (list.error) throw new Error('Could not load enrolled exams')
    return list.data.map(row => {
      const sub = statuses.submitted.get(row.id)
      if (!sub) return { ...row, state: 'available' as const }
      if (statuses.retakes.has(row.id)) return { ...row, state: 'retake' as const }
      return { ...row, ...sub, state: 'completed' as const }
    })
  }

  const available = []
  const completedExams = []
  const submissions = []
  for (const row of cards ?? await legacyCards(user.id)) {
    const groups = row.group_name ? { name: row.group_name } : null
    const courses = row.course_title ? { title: row.course_title } : null
    if (row.state !== 'completed') {
      available.push({ ...row, groups, courses })
    } else {
      completedExams.push({
        id: row.id, title: row.title, type: row.type, duration_minutes: row.duration_minutes,
        assigned_student_id: row.assigned_student_id, groups, courses,
      })
    }
    if (row.state !== 'available') {
      const published = row.state === 'completed' && row.grading_status === 'published'
      submissions.push({
        exam_id: row.id, grading_status: published ? 'published' : 'pending',
        score: published ? row.score ?? null : null,
        max_score: published ? row.max_score ?? null : null,
        teacher_comment: published ? row.teacher_comment ?? null : null,
      })
    }
  }
  const availableExams = await withSignedAttachments(available)

  return (
    <StudentExamsClient
      availableExams={availableExams}
      completedExams={completedExams}
      submissions={submissions}
      userId={user.id}
      violationWarningThreshold={policies.violation_warning_threshold}
      openExamId={openExamId}
    />
  )
}
