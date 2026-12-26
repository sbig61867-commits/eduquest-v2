export const dynamic = 'force-dynamic'

import { getTranslations, getLocale } from 'next-intl/server'
import type { Locale } from '@/i18n/config'
import { createClient, getAuthUser } from '@/lib/supabase/server'
import Link from 'next/link'
import { BookOpen, ClipboardList, BarChart2, Bell } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import { SurveyCard } from '@/components/student/survey-card'
import { AnnouncementsBanner, type StudentAnnouncement } from '@/components/student/announcements-banner'
import { isScoreVisible } from '@/lib/score-visibility'
import { loadStudentExamList } from '@/lib/data/student-exams'

interface LessonRow { id: string; title: string; created_at: string; groups: { name: string } | null }
interface GradeRow { id: string; exam_id: string; score: number; max_score: number | null; grading_status: string | null }

export default async function StudentDashboard() {
  const t = await getTranslations('student.dashboard')
  const locale = (await getLocale()) as Locale
  const supabase = await createClient()
  const user = await getAuthUser(supabase)

  // Only lessons depend on group membership. Start independent reads immediately.
  async function loadRecentLessons() {
    // Same scoping as /student/lessons: published lessons in the student's active groups only
    // (an archived group — is_active = false — is hidden from students; its membership stays).
    const { data: groupRows } = await supabase
      .from('group_students')
      .select('group_id, groups!inner(is_active)')
      .eq('student_id', user?.id ?? '')
      .eq('groups.is_active', true)
    const groupIds = (groupRows ?? []).map(r => r.group_id)
    return groupIds.length === 0
      ? { data: [] as LessonRow[], count: 0 }
      : supabase
          .from('lessons')
          .select('id, title, created_at, groups(name)', { count: 'exact' })
          .eq('is_published', true)
          .in('group_id', groupIds)
          .order('created_at', { ascending: false })
          .limit(5)
  }

  const [{ data: recentLessons, count: lessonCount }, { data: examRows }, { count: submissions }, { data: grades }, { data: announcementRows }] = await Promise.all([
    loadRecentLessons(),
    // Students have no direct exams SELECT; count enrolled exams via the list.
    loadStudentExamList(supabase),
    supabase.from('exam_submissions').select('*', { count: 'exact', head: true }).eq('student_id', user?.id ?? ''),
    // exam_submissions, not grades: visibility depends on grading_status, and
    // the teacher's manual grade lives here. Over-fetch, then filter to 5.
    supabase.from('exam_submissions').select('id, exam_id, score, max_score, grading_status').eq('student_id', user?.id ?? '').not('score', 'is', null).order('submitted_at', { ascending: false }).limit(20),
    // Students have no direct announcements SELECT; the RPC applies publication
    // state, the date window and audience targeting server-side.
    supabase.rpc('get_student_announcements'),
  ])
  const exams = examRows.length
  const announcements = (announcementRows ?? []) as unknown as StudentAnnouncement[]

  const cards = [
    { label: t('statLessons'), value: lessonCount ?? 0, icon: BookOpen, color: 'text-blue-400', bg: 'bg-blue-500/10' },
    { label: t('statUpcoming'), value: exams ?? 0, icon: ClipboardList, color: 'text-violet-400', bg: 'bg-violet-500/10' },
    { label: t('statTaken'), value: submissions ?? 0, icon: BarChart2, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
    { label: t('statNotifications'), value: '0', icon: Bell, color: 'text-amber-400', bg: 'bg-amber-500/10' },
  ]

  const lessonList = (recentLessons ?? []) as unknown as LessonRow[]
  // Students have no exams SELECT, so titles/types come from the exam list.
  const examById = new Map(examRows.map(e => [e.id, e]))
  const gradeList = ((grades ?? []) as GradeRow[])
    .filter(g => isScoreVisible(g.grading_status, examById.get(g.exam_id)?.type, examById.get(g.exam_id)?.has_manual_questions))
    .slice(0, 5)

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white">{t('title')}</h2>
        <p className="text-slate-400 mt-1">{t('subtitle')}</p>
      </div>

      <AnnouncementsBanner announcements={announcements} track />

      <SurveyCard />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <div key={card.label} className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <p className="text-slate-400 text-sm">{card.label}</p>
                <div className={`p-2 rounded-lg ${card.bg}`}>
                  <Icon className={`w-5 h-5 ${card.color}`} />
                </div>
              </div>
              <p className="text-3xl font-bold text-white">{card.value}</p>
            </div>
          )
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
          <h3 className="text-white font-semibold mb-4">{t('latestLessons')}</h3>
          {lessonList.length === 0 ? (
            <p className="text-slate-500 text-sm">{t('noLessons')}</p>
          ) : (
            <ul className="space-y-3">
              {lessonList.map(l => (
                <li key={l.id}>
                  <Link href="/student/lessons" className="flex items-center gap-3 group">
                    <div className="w-8 h-8 rounded-lg bg-blue-600/20 flex items-center justify-center shrink-0">
                      <BookOpen className="w-4 h-4 text-blue-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-white text-sm font-medium truncate group-hover:text-blue-400 transition-colors">{l.title}</p>
                      <p className="text-slate-500 text-xs">{l.groups?.name ?? '—'} · {formatDate(l.created_at, locale)}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
          <h3 className="text-white font-semibold mb-4">{t('myGrades')}</h3>
          {gradeList.length === 0 ? (
            <p className="text-slate-500 text-sm">{t('noGrades')}</p>
          ) : (
            <ul className="space-y-3">
              {gradeList.map(g => (
                <li key={g.id} className="flex items-center justify-between gap-3">
                  <p className="text-white text-sm font-medium truncate">{examById.get(g.exam_id)?.title ?? 'Exam'}</p>
                  <span className="text-emerald-400 text-sm font-semibold shrink-0">{g.score}{g.max_score != null ? `/${g.max_score}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
