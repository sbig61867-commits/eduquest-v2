import type { SupabaseClient } from '@supabase/supabase-js'
import { isScoreVisible } from '@/lib/score-visibility'
import type { StudentAnnouncement } from '@/components/student/announcements-banner'

export interface PendingSurvey { id: string; title: string; groupName: string }

interface DashboardSummary {
  survey?: PendingSurvey | null
  announcements: StudentAnnouncement[]
  exams: number
  submissions: number
  lessonCount: number
  lessons: { id: string; title: string; created_at: string; groups: { name: string } | null }[]
  grades: {
    id: string; exam_id: string; title: string | null; score: number; max_score: number | null
    grading_status: string | null; type: string | null; has_manual_questions: boolean | null
  }[]
}

export async function loadDashboardSummary(db: SupabaseClient): Promise<DashboardSummary | null> {
  // Enable only after the database migration is verified.
  if (process.env.STUDENT_DASHBOARD_SUMMARY !== 'on') return null
  const { data, error } = await db.rpc('get_student_dashboard_summary')
  if (error || !data) return null
  const summary = data as DashboardSummary
  if (!Array.isArray(summary.announcements) || !Array.isArray(summary.lessons) || !Array.isArray(summary.grades) ||
      ![summary.exams, summary.submissions, summary.lessonCount].every(n => Number.isSafeInteger(n) && n >= 0)) return null
  return {
    ...summary,
    lessons: summary.lessons.slice(0, 5),
    grades: summary.grades.filter(g =>
      isScoreVisible(g.grading_status, g.type, g.has_manual_questions ?? true)
    ).slice(0, 5),
  }
}
