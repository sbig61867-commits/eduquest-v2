export const dynamic = 'force-dynamic'

import { loadGradeCards } from '@/lib/data/student-grades'
import { isViolation } from '@/lib/proctoring-events'
import { getTranslations, getLocale } from 'next-intl/server'
import type { Locale } from '@/i18n/config'
import { createClient, getAuthUser } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { BarChart2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/utils'
import { loadStudentExamList, type StudentExamMeta } from '@/lib/data/student-exams'
import { AppealButton, type AppealSummary } from '@/components/student/appeal-panel'
import { isScoreVisible } from '@/lib/score-visibility'

interface RawSubmission {
  id: string
  exam_id: string
  score: number
  max_score: number | null
  submitted_at: string
  grading_status: string | null
  proctoring_events: Array<{ type?: string }> | null
}

export default async function GradesPage() {
  const t = await getTranslations('student.grades')
  const locale = (await getLocale()) as Locale
  const supabase = await createClient()
  const user = await getAuthUser(supabase)
  if (!user) redirect('/login')

  // Compatibility for installations awaiting student_grade_cards_migration.sql.
  async function legacyGrades(studentId: string) {
    // Students have no direct SELECT on exams (answers must never leak), so a
    // joined `exams(title)` comes back null. Titles, types and point totals come
    // from the student exam list instead (metadata only, enrollment-scoped).
    const [{ data: raw }, { data: listedExams }] = await Promise.all([
      supabase
        .from('exam_submissions')
        .select('id, exam_id, score, max_score, submitted_at, grading_status, proctoring_events')
        .eq('student_id', studentId)
        .eq('status', 'submitted')
        .not('score', 'is', null)
        .order('submitted_at', { ascending: false }),
      loadStudentExamList(supabase),
    ])

    // A student has no RLS read on exam_appeals rows other than their own
    // (student_id = auth.uid()), so this is a direct, un-elevated query.
    const submissionIds = (raw ?? []).map(s => s.id)
    const { data: appeals } = submissionIds.length
      ? await supabase
          .from('exam_appeals')
          .select('id, submission_id, status, student_message, teacher_response, created_at, resolved_at')
          .in('submission_id', submissionIds)
      : { data: [] as never[] }
    const appealMap = new Map<string, AppealSummary>(
      (appeals ?? []).map(a => [a.submission_id, a as unknown as AppealSummary])
    )

    const examMap = new Map<string, StudentExamMeta>(listedExams.map(e => [e.id, e]))
    // The feed's `type` is authoritative; the duration sentinel is only the
    // fallback for a database without student_exams_expose_type_migration.
    const isHomework = (e?: StudentExamMeta) => !!e && (e.type ? e.type === 'homework' : (e.duration_minutes <= 0 || e.duration_minutes >= 43200))

    // Unpublished homework keeps its auto-score out of sight until the teacher publishes.
    const visible = ((raw ?? []) as RawSubmission[]).filter(sub => {
      const exam = examMap.get(sub.exam_id)
      return isScoreVisible(sub.grading_status, exam ? (isHomework(exam) ? 'homework' : 'exam') : undefined, exam?.has_manual_questions)
    })

    return visible.map(sub => {
      const exam = examMap.get(sub.exam_id)
      const max = sub.max_score
        ?? exam?.total_points
        ?? null
      return {
        id: sub.id, score: sub.score, submitted_at: sub.submitted_at,
        appeal: appealMap.get(sub.id) ?? null,
        title: exam?.title ?? '—',
        homework: isHomework(exam),
        max,
        pct: max && max > 0 ? Math.round((sub.score / max) * 100) : null,
        flagged: (sub.proctoring_events ?? []).some(isViolation),
      }
    })
  }

  const submissions = await loadGradeCards(supabase) ?? await legacyGrades(user.id)
  const percentages = submissions.flatMap(s => s.pct === null ? [] : [s.pct])
  const avg = percentages.length
    ? Math.round(percentages.reduce((sum, pct) => sum + pct, 0) / percentages.length)
    : null

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white">{t('title')}</h2>
        <p className="text-slate-400 mt-1">{t('gradedCount', { count: submissions.length })}</p>
      </div>

      {avg !== null && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <p className="text-slate-400 text-sm mb-1">{t('average')}</p>
            <p className={`text-3xl font-bold ${avg >= 70 ? 'text-emerald-400' : avg >= 50 ? 'text-amber-400' : 'text-red-400'}`}>{avg}%</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <p className="text-slate-400 text-sm mb-1">{t('taken')}</p>
            <p className="text-3xl font-bold text-white">{submissions.length}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <p className="text-slate-400 text-sm mb-1">{t('passed')}</p>
            <p className="text-3xl font-bold text-emerald-400">
              {percentages.filter(pct => pct >= 60).length}
            </p>
          </div>
        </div>
      )}

      {!submissions.length ? (
        <div className="text-center py-20 bg-slate-900 border border-slate-800 rounded-xl">
          <BarChart2 className="w-12 h-12 text-slate-600 mx-auto mb-3" />
          <p className="text-slate-400">{t('empty')}</p>
        </div>
      ) : (
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="text-start text-xs font-medium text-slate-400 uppercase tracking-wider px-5 py-3">{t('colExam')}</th>
                <th className="text-start text-xs font-medium text-slate-400 uppercase tracking-wider px-5 py-3">{t('colScore')}</th>
                <th className="text-start text-xs font-medium text-slate-400 uppercase tracking-wider px-5 py-3 hidden md:table-cell">{t('colDate')}</th>
                <th className="text-start text-xs font-medium text-slate-400 uppercase tracking-wider px-5 py-3">{t('colResult')}</th>
                <th className="text-start text-xs font-medium text-slate-400 uppercase tracking-wider px-5 py-3">{t('colProctoring')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {submissions.map(sub => {
                const passed = sub.pct !== null && sub.pct >= 60
                return (
                  <tr key={sub.id} className="hover:bg-slate-800/50 transition-colors">
                    <td className="px-5 py-4 text-white text-sm font-medium">
                      <Badge variant={sub.homework ? 'blue' : 'gray'}>{sub.homework ? t('typeHomework') : t('typeExam')}</Badge>
                      <span className="ms-2">{sub.title}</span>
                    </td>
                    <td className="px-5 py-4">
                      {sub.pct === null ? sub.score : <span className={`text-sm font-bold ${passed ? 'text-emerald-400' : 'text-red-400'}`}>
                        {sub.score}/{sub.max} ({sub.pct}%)
                      </span>}
                    </td>
                    <td className="px-5 py-4 hidden md:table-cell text-slate-400 text-sm">{formatDate(sub.submitted_at, locale)}</td>
                    <td className="px-5 py-4">{sub.pct === null ? '—' : <Badge variant={passed ? 'green' : 'red'}>{passed ? t('resultPass') : t('resultFail')}</Badge>}</td>
                    <td className="px-5 py-4">
                      {sub.flagged && (
                        <AppealButton submissionId={sub.id} existing={sub.appeal} />
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
