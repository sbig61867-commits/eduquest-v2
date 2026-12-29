'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ClipboardList, ShieldCheck, Clock, Play, CheckCircle2, RotateCcw, BookOpen, GraduationCap } from 'lucide-react'
import type { PlayableExam as StudentExam } from '@/lib/data/student-exams'

// The exam screen pulls in LiveKit (~480 KB) and the proctoring detectors.
// Load it only when a student actually opens an exam, not with the list.
const ExamTaker = dynamic(() => import('./exam-taker').then(m => m.ExamTaker), {
  ssr: false,
  loading: () => <div className="h-64 rounded-xl bg-slate-800 animate-pulse" />,
})

type ExamWithContext = StudentExam & {
  groups?: { name: string } | null
  courses?: { title: string } | null
}

type ResultCard = Pick<ExamWithContext, 'id' | 'title' | 'type' | 'duration_minutes' | 'assigned_student_id' | 'groups' | 'courses'>

interface Submission {
  exam_id: string
  score: number | null
  max_score: number | null
  grading_status: string
  teacher_comment?: string | null
}

interface Props {
  availableExams: ExamWithContext[]
  completedExams:  ResultCard[]
  submissions: Submission[]
  userId: string
  violationWarningThreshold?: number
  /** Deep link from the lesson page: open this exam/homework immediately. */
  openExamId?: string
}

// Homework is stored in the exams table with type='homework' — it is split
// from formal timed exams so students don't mistake lesson homework for an
// exam. `type` is the real discriminator and is authoritative whenever the
// feed supplies it (student_exams_expose_type_migration.sql). The duration
// sentinel (43200 = untimed; legacy rows 0) is only a fallback for feeds
// that predate that migration: on its own it misclassified a real exam
// saved with duration 0 or >= 43200 as untimed homework, which also
// disabled its countdown and auto-submit.
const isHomework = (e: ResultCard) =>
  e.type ? e.type === 'homework' : (e.duration_minutes <= 0 || e.duration_minutes >= 43200)
const untimedLabel = (e: ResultCard, untimed: string, minutes: string) => isHomework(e) ? untimed : minutes

// A student enrolled in several subjects (e.g. an English course AND a
// trainer-preparation course) must see each one in its own section, never a
// single merged list — an exam belongs to either a course or a group, and
// that is what identifies the subject it came from.
const subjectOf = (e: ResultCard, other: string) => e.courses?.title ?? e.groups?.name ?? other
const isCourse  = (e: ResultCard) => !!e.courses?.title

interface SubjectBucket {
  name: string
  fromCourse: boolean
  homework: ExamWithContext[]
  exams: ExamWithContext[]
  completed: ResultCard[]
}

export function StudentExamsClient({ availableExams, completedExams, submissions, userId, violationWarningThreshold = 5, openExamId }: Props) {
  const t = useTranslations('student.exams')
  // `?open=<id>` lets the lesson page hand the student straight into the
  // homework attached to that lesson. Only rows already in availableExams
  // are honoured, so the param can't surface anything the feed withheld.
  const [activeExam, setActiveExam] = useState<StudentExam | null>(
    () => (openExamId ? availableExams.find(e => e.id === openExamId) ?? null : null)
  )

  if (activeExam) {
    return <ExamTaker exam={activeExam} userId={userId} tenantId="" violationWarningThreshold={violationWarningThreshold} onFinish={() => window.location.replace(window.location.pathname)} />
  }

  const submissionMap = Object.fromEntries(submissions.map(s => [s.exam_id, s]))

  // Group everything by subject, preserving the order each subject first
  // appears in (the server already sorts newest-first).
  const subjects = new Map<string, SubjectBucket>()
  const bucketFor = (e: ResultCard): SubjectBucket => {
    const name = subjectOf(e, t('otherSubject'))
    let b = subjects.get(name)
    if (!b) {
      b = { name, fromCourse: isCourse(e), homework: [], exams: [], completed: [] }
      subjects.set(name, b)
    }
    return b
  }
  for (const e of availableExams) {
    const b = bucketFor(e)
    ;(isHomework(e) ? b.homework : b.exams).push(e)
  }
  for (const e of completedExams) bucketFor(e).completed.push(e)

  const nothingAtAll = availableExams.length === 0 && completedExams.length === 0

  function ActiveCard({ exam, homework }: { exam: ExamWithContext; homework: boolean }) {
    const isRetake = !!submissionMap[exam.id]
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 hover:border-slate-700 transition-colors">
        <div className="flex items-start justify-between mb-3">
          <h3 className="text-white font-semibold flex-1 min-w-0">{exam.title}</h3>
          {exam.assigned_student_id && <Badge variant="blue">{t('forYou')}</Badge>}
          {isRetake && <Badge variant="yellow">{t('retry')}</Badge>}
        </div>
        {exam.instructions && <p className="text-slate-400 text-sm mb-3 line-clamp-2 whitespace-pre-line">{exam.instructions}</p>}
        <div className="flex items-center gap-4 mb-4 text-sm text-slate-500">
          <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{untimedLabel(exam, t('untimed'), t('minutesShort', { count: exam.duration_minutes }))}</span>
          <span className="flex items-center gap-1"><ClipboardList className="w-3.5 h-3.5" />{t('questionCount', { count: exam.question_count })}</span>
          {exam.proctoring_enabled && (
            <span className="flex items-center gap-1 text-blue-400"><ShieldCheck className="w-3.5 h-3.5" />{t('proctored')}</span>
          )}
        </div>
        <Button className="w-full" onClick={() => setActiveExam(exam)}>
          {isRetake
            ? <><RotateCcw className="w-4 h-4" /> {homework ? t('redoHomework') : t('redoExam')}</>
            : <><Play className="w-4 h-4" /> {homework ? t('solveHomework') : t('startExam')}</>}
        </Button>
      </div>
    )
  }

  function CompletedCard({ exam }: { exam: ResultCard }) {
    const sub = submissionMap[exam.id]
    const published = sub?.grading_status === 'published'
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 opacity-75">
        <div className="flex items-start justify-between mb-3">
          <h3 className="text-white font-semibold flex-1 min-w-0">{exam.title}</h3>
          {exam.assigned_student_id && <Badge variant="blue">{t('forYou')}</Badge>}
          <Badge variant="green"><CheckCircle2 className="w-3 h-3" /> {t('submitted')}</Badge>
        </div>
        <div className="flex items-center gap-4 text-sm text-slate-500">
          <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{untimedLabel(exam, t('untimed'), t('minutesShort', { count: exam.duration_minutes }))}</span>
          {published && sub?.score != null ? (
            <span className="text-emerald-400 font-medium">
              {t('score')}: {sub.score}{sub.max_score ? ` / ${sub.max_score} (${Math.round(((sub.score ?? 0) / sub.max_score) * 100)}%)` : ''}
            </span>
          ) : (
            <span className="text-amber-400 text-xs">{t('resultsPending')}</span>
          )}
        </div>
        {sub?.teacher_comment && (
          <div className="mt-3 rounded-lg bg-slate-800/70 border border-slate-700 px-3 py-2">
            <p className="text-xs text-slate-400 mb-1">{t('teacherComment')}</p>
            <p className="text-sm text-slate-200 whitespace-pre-line">{sub.teacher_comment}</p>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-white">{t('title')}</h2>
        <p className="text-slate-400 mt-1">
          {t('summary', { available: availableExams.length, completed: completedExams.length })}
          {subjects.size > 1 && ` · ${t('subjectCount', { count: subjects.size })}`}
        </p>
      </div>

      {nothingAtAll ? (
        <div className="text-center py-20 bg-slate-900 border border-slate-800 rounded-xl">
          <ClipboardList className="w-12 h-12 text-slate-600 mx-auto mb-3" />
          <p className="text-slate-400">{t('empty')}</p>
        </div>
      ) : (
        [...subjects.values()].map(subject => {
          const pending = subject.homework.length + subject.exams.length
          return (
            <section key={subject.name} className="border border-slate-800 rounded-2xl overflow-hidden">
              {/* One clearly-separated block per subject, so two courses never blur together */}
              <header className="flex items-center gap-2.5 px-5 py-3.5 bg-slate-900/80 border-b border-slate-800">
                {subject.fromCourse
                  ? <BookOpen className="w-4 h-4 text-violet-400 shrink-0" />
                  : <GraduationCap className="w-4 h-4 text-blue-400 shrink-0" />}
                <h3 className="text-white font-semibold truncate">{subject.name}</h3>
                <span className="text-slate-500 text-xs me-auto shrink-0">
                  {pending > 0 ? t('pending', { count: pending }) : t('allDone')}
                  {subject.completed.length > 0 && ` · ${t('submittedCount', { count: subject.completed.length })}`}
                </span>
              </header>

              <div className="p-5 space-y-5">
                {[
                  { label: `📋 ${t('sectionHomework')}`, list: subject.homework, homework: true },
                  { label: `🕒 ${t('sectionExams')}`, list: subject.exams, homework: false },
                ].filter(s => s.list.length > 0).map(section => (
                  <div key={section.label} className="space-y-3">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{section.label}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {section.list.map(exam => (
                        <ActiveCard key={exam.id} exam={exam} homework={section.homework} />
                      ))}
                    </div>
                  </div>
                ))}

                {subject.completed.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{`✅ ${t('sectionDone')}`}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {subject.completed.map(exam => <CompletedCard key={exam.id} exam={exam} />)}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
