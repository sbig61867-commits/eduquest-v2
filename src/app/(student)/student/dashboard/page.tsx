import { StudentWeek } from '@/components/student/student-week'
export const dynamic = 'force-dynamic'

import { loadRecentStudentLessons } from '@/lib/data/student-lessons'
import { getTranslations, getLocale } from 'next-intl/server'
import type { Locale } from '@/i18n/config'
import { createClient, getAuthUser } from '@/lib/supabase/server'
import Link from 'next/link'
import { BookOpen, ClipboardList, BarChart2, Bell } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import { SurveyCard } from '@/components/student/survey-card'
import { AnnouncementsBanner, type StudentAnnouncement } from '@/components/student/announcements-banner'
import { ShareDashboardAnnouncements } from '@/components/student/announcement-popup'
import { isScoreVisible } from '@/lib/score-visibility'
import { loadStudentExamList } from '@/lib/data/student-exams'
import { loadDashboardSummary } from '@/lib/data/student-dashboard'

interface LessonRow { id: string; title: string; created_at: string; groups: { name: string } | null }
interface GradeRow { id: string; exam_id: string; score: number; max_score: number | null; grading_status: string | null }

export default async function StudentDashboard() {
  const t = await getTranslations('student.dashboard')
  const locale = (await getLocale()) as Locale
  const supabase = await createClient()
  const user = await getAuthUser(supabase)


  async function loadSummary() {
    const summary = await loadDashboardSummary(supabase)
    if (summary) return { ...summary, announcementsError: null }

    const [lessonsResult, { data: examRows }, { count: submissions }, { data: grades }, feed] = await Promise.all([
      loadRecentStudentLessons(supabase, user?.id ?? '', 'dashboard'),
      // Students have no direct exams SELECT; count enrolled exams via the list.
      loadStudentExamList(supabase),
      supabase.from('exam_submissions').select('*', { count: 'exact', head: true }).eq('student_id', user?.id ?? ''),
      // exam_submissions, not grades: visibility depends on grading_status, and
      // the teacher's manual grade lives here. Over-fetch, then filter to 5.
      supabase.from('exam_submissions').select('id, exam_id, score, max_score, grading_status').eq('student_id', user?.id ?? '').not('score', 'is', null).order('submitted_at', { ascending: false }).limit(20),
      supabase.rpc('get_student_announcements'),
    ])
    const { data: recentLessons, count: lessonCount } = lessonsResult
    const examById = new Map(examRows.map(e => [e.id, e]))
    return {
      exams: examRows.length,
      announcements: (feed.data ?? []) as unknown as StudentAnnouncement[],
      announcementsError: feed.error,
      survey: undefined,
      submissions,
      lessonCount,
      lessons: (recentLessons ?? []) as unknown as LessonRow[],
      grades: ((grades ?? []) as GradeRow[])
        .filter(g => isScoreVisible(g.grading_status, examById.get(g.exam_id)?.type, examById.get(g.exam_id)?.has_manual_questions))
        .slice(0, 5)
        .map(g => ({ ...g, title: examById.get(g.exam_id)?.title })),
    }
  }

  const {
    exams, submissions, lessonCount, lessons: lessonList, grades: gradeList,
    announcements, announcementsError, survey,
  } = await loadSummary()

  const cards = [
    { href: '/student/lessons', label: t('statLessons'), value: lessonCount ?? 0, icon: BookOpen, color: 'text-blue-400', bg: 'bg-blue-500/10' },
    { href: '/student/exams', label: t('statUpcoming'), value: exams ?? 0, icon: ClipboardList, color: 'text-violet-400', bg: 'bg-violet-500/10' },
    { href: '/student/grades', label: t('statTaken'), value: submissions ?? 0, icon: BarChart2, color: 'text-emerald-400', bg: 'bg-emerald-500/10' },
    { href: '/student/notifications', label: t('statNotifications'), value: null, icon: Bell, color: 'text-amber-400', bg: 'bg-amber-500/10' },
  ]


  return (
    <div className="academic-dashboard academic-student space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white">{t('title')}</h2>
        <p className="text-slate-400 mt-1">{t('subtitle')}</p>
      </div>

      <ShareDashboardAnnouncements feed={announcementsError ? null : announcements} />
      <AnnouncementsBanner announcements={announcements} track />

      <SurveyCard key={survey === undefined ? 'fallback' : survey?.id ?? 'none'} initialSurvey={survey} />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <Link href={card.href} prefetch={false} key={card.label} className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <p className="text-slate-400 text-sm">{card.label}</p>
                <div className={`p-2 rounded-lg ${card.bg}`}>
                  <Icon className={`w-5 h-5 ${card.color}`} />
                </div>
              </div>
              <p className="text-3xl font-bold text-white">{card.value ?? <span aria-hidden>{locale === 'ar' ? '←' : '→'}</span>}</p>
            </Link>
          )
        })}
      </div>

      <StudentWeek key={user?.id} />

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
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-white text-sm font-medium truncate">{g.title ?? t('myGrades')}</p>
                  <span className="text-emerald-400 text-sm font-semibold shrink-0">{g.score}{g.max_score != null ? `/${g.max_score}` : ''}</span>
                  {g.max_score != null && g.max_score > 0 && (
                    <progress className="desk-score" aria-label={g.title ?? t('myGrades')} value={g.score} max={g.max_score} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
