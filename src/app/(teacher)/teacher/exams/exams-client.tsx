'use client'
import { confirmDialog } from '@/lib/confirm-dialog'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/toast'
import { ClipboardPenLine, ChartColumn, ListOrdered, Plus, ClipboardList, Sparkles, Trash2, EyeOff, ShieldCheck, X, BarChart2, AlertTriangle, Users, ChevronDown, ChevronUp, CheckCircle2, XCircle, Save, Send, FileQuestion, Upload, GraduationCap, UserRoundPen, MessageSquareText } from 'lucide-react'
import { formatDate, formatDateTime } from '@/lib/utils'
import { AiProgress } from '@/components/shared/ai-progress'
import { SimilarityPanel } from '@/components/teacher/similarity-panel'
import type { SimilarPair } from '@/lib/answer-similarity'
import { extractFilesText } from '@/lib/ai/extract-client'
import type { Question } from '@/types'
import { createClient } from '@/lib/supabase/client'
import { toTeacherExamRow, type TeacherExamRow } from '@/lib/data/teacher-exams'
import { useTranslations, useLocale } from 'next-intl'
import type { Locale } from '@/i18n/config'

interface ResultRow {
  student_id: string; submission_id: string | null; name: string; email: string; submitted: boolean
  answers?: Record<string, string>
  score: number | null; max_score: number; grading_status: string | null
  submitted_at: string | null; violations: number
  /** Signed photos of handwritten answers, by question id (individual tasks). */
  answer_file_urls?: Record<string, string>
  teacher_comment?: string | null
}
interface ExamResults {
  title: string; group_name: string; max_score: number
  submitted_count: number; roster_count: number
  questions: Question[]
  results: ResultRow[]
  group_id?: string | null
  individual?: boolean
  counts_toward_grade?: boolean
  instructions?: string | null
  attachment_urls?: string[]
  /** Collusion hints between submitted students (src/lib/answer-similarity.ts). */
  similarity?: SimilarPair[]
}

const isAutoQ = (q: Question) => q.type === 'mcq' || q.type === 'true_false'
const isAutoCorrect = (q: Question, ans?: string) =>
  (ans ?? '').trim().toLowerCase() === (q.correct_answer ?? '').trim().toLowerCase()

// The list carries the question COUNT only; the questions are read when the
// viewer is opened (the teacher's own session — RLS, as for the list).
type Exam = TeacherExamRow
interface Group { id: string; name: string }
interface Course { id: string; title: string }
type Kind = 'exam' | 'homework'
interface Props {
  initialExams: Exam[]; groups: Group[]; courses?: Course[]; proctoringDefault?: boolean
  /** Open the create modal for one course (arriving from the course builder). */
  openFor?: { courseId: string; kind: Kind }
  /** Open this exam's results straight away (arriving from a student's record). */
  openResultsFor?: string
}

interface ExamForm {
  title: string; target: 'group' | 'course'; group_id: string; course_id: string; kind: Kind
  duration_minutes: number; proctoring_enabled: boolean; due_date: string
  /** Optional Safe Exam Browser Config Key (proctored exams). */
  seb_config_key?: string
}

export function ExamsClient({ initialExams, groups, courses = [], proctoringDefault = false, openFor, openResultsFor }: Props) {
  const router = useRouter()
  const t = useTranslations('teacher')
  const tAi = useTranslations('common.ai')
  const locale = useLocale() as Locale
  const [exams, setExams] = useState(initialExams)
  const blankForm = (over: Partial<ExamForm> = {}): ExamForm => ({
    title: '', target: groups.length || !courses.length ? 'group' : 'course',
    group_id: groups[0]?.id ?? '', course_id: courses[0]?.id ?? '', kind: 'exam',
    duration_minutes: 60, proctoring_enabled: proctoringDefault, due_date: '', ...over,
  })
  const [showModal, setShowModal] = useState(!!openFor)
  const [form, setForm] = useState<ExamForm>(() =>
    blankForm(openFor ? { target: 'course', course_id: openFor.courseId, kind: openFor.kind } : {}))
  const [questions, setQuestions] = useState<Question[]>([])
  const [aiTopic, setAiTopic] = useState('')
  const [aiCount, setAiCount] = useState(10)
  const [aiLoading, setAiLoading] = useState(false)
  const [loading, setLoading] = useState(false)

  const [genMode, setGenMode] = useState<'topic' | 'file'>('topic')
  const [examFiles, setExamFiles] = useState<File[]>([])
  const examFileRef = useRef<HTMLInputElement>(null)
  const [examQTypes, setExamQTypes] = useState<Set<string>>(new Set(['mcq', 'true_false']))
  const [examTypePoints, setExamTypePoints] = useState<Record<string, number>>({ mcq: 1, true_false: 1, essay: 1 })
  const [examFileCount, setExamFileCount] = useState(10)
  const [examFileInstructions, setExamFileInstructions] = useState('')
  const [examFileLoading, setExamFileLoading] = useState(false)
  const [examFileError, setExamFileError] = useState('')

  function toggleExamQType(qt: string) {
    setExamQTypes(prev => {
      const next = new Set(prev)
      if (next.has(qt)) next.delete(qt)
      else next.add(qt)
      return next
    })
  }

  async function generateExamFromFile() {
    if (examFiles.length === 0 || examQTypes.size === 0) return
    setExamFileLoading(true); setExamFileError('')
    try {
      const extracted = await extractFilesText(examFiles, tAi)
      if ('error' in extracted) { setExamFileError(extracted.error); setExamFileLoading(false); return }
      const fd = new FormData()
      fd.append('sourceText', extracted.combined)
      fd.append('types', [...examQTypes].join(','))
      fd.append('count', String(examFileCount))
      fd.append('instructions', examFileInstructions)
      fd.append('avoid', JSON.stringify(questions.map(q => q.text).slice(-100)))
      const res = await fetch('/api/ai/generate-homework-from-file', { method: 'POST', body: fd })
      const data = await res.json()
      if (res.ok && data.questions) {
        const withPoints = (data.questions as Question[]).map(q => ({
          ...q,
          points: examTypePoints[q.type] ?? q.points,
        }))
        setQuestions(prev => [...prev, ...withPoints])
        if (!form.title && examFiles[0]) setForm(p => ({ ...p, title: examFiles[0].name.replace(/\.\w+$/, '') }))
        if (data.delivered < data.requested) {
          setExamFileError(t('exams.modal.partialGeneration', { delivered: data.delivered, requested: data.requested }))
        }
      } else {
        setExamFileError(data.error ?? t('exams.modal.generateFailed'))
      }
    } catch {
      setExamFileError(t('exams.modal.connectionError'))
    }
    setExamFileLoading(false)
  }
  const [selectedQ, setSelectedQ] = useState<Set<string>>(new Set())
  const [bulkPts, setBulkPts] = useState(1)
  const [results, setResults] = useState<ExamResults | null>(null)
  const [resultsLoading, setResultsLoading] = useState(false)
  const [viewQuestions, setViewQuestions] = useState<{ title: string; questions: Question[] } | null>(null)
  async function openQuestions(exam: Exam) {
    const { data, error } = await createClient().from('exams').select('questions').eq('id', exam.id).single()
    if (error || !data) { toast.error(error?.message ?? t('exams.questionsViewer.loadFailed')); return }
    setViewQuestions({ title: exam.title, questions: (data.questions as Question[] | null) ?? [] })
  }
  const [expandedRow, setExpandedRow] = useState<string | null>(null)
  const [manualPts, setManualPts] = useState<Record<string, Record<string, number>>>({})
  const [gradeBusy, setGradeBusy] = useState('')
  const [resultsExamId, setResultsExamId] = useState('')

  const request = useRef<AbortController | null>(null)
  const [pending, setPending] = useState('')
  useEffect(() => () => request.current?.abort(), [])

  function closeResults() {
    request.current?.abort()
    setResults(null)
    setResultsLoading(false)
    setPending('')
  }

  async function openResults(examId: string, detail?: ResultRow | 'similarity') {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const params = new URLSearchParams({ exam_id: examId })
    if (!detail) {
      setResultsLoading(true); setResults(null); setExpandedRow(null); setManualPts({})
      setResultsExamId(examId)
    } else if (detail === 'similarity') {
      params.set('similarity', '1')
    } else {
      setExpandedRow(null)
      params.set('student_id', detail.student_id)
    }
    setPending(typeof detail === 'object' ? detail.student_id : detail ?? '')
    try {
      const res = await fetch('/api/exams/results?' + params, { signal: controller.signal })
      const payload = await res.json()
      if (controller.signal.aborted) return
      if (!res.ok) { toast.error(payload.error ?? t('exams.results.loadFailed')); return }
      if (!detail) setResults(payload)
      else if (detail === 'similarity') {
        setResults(prev => prev && ({ ...prev, similarity: payload.similarity }))
      } else {
        const row = payload.results?.[0]
        if (!row || row.student_id !== detail.student_id || row.submission_id !== detail.submission_id) {
          toast.error(t('exams.results.loadFailed'))
          return
        }
        setResults(prev => prev && ({ ...prev, results: prev.results.map(r =>
          r.student_id === detail.student_id ? { ...r, ...row } : r
        ) }))
        setExpandedRow(detail.student_id)
      }
    } catch {
      if (!controller.signal.aborted) toast.error(t('exams.results.loadFailed'))
    } finally {
      if (!controller.signal.aborted) { setResultsLoading(false); setPending('') }
    }
  }

  // A student's record links here to review and grade an individual task.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot deep link; openResults sets state after its fetch
    if (openResultsFor) void openResults(openResultsFor)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [comments, setComments] = useState<Record<string, string>>({})

  function autoScore(r: ResultRow): number {
    if (!results) return 0
    return results.questions.reduce((s, q) =>
      s + (isAutoQ(q) && isAutoCorrect(q, r.answers?.[q.id] ?? '') ? q.points : 0), 0)
  }
  function totalFor(r: ResultRow): number {
    if (!results || !r.submission_id) return 0
    const manual = manualPts[r.submission_id] ?? {}
    const manualSum = results.questions.filter(q => !isAutoQ(q))
      .reduce((s, q) => s + (manual[q.id] ?? 0), 0)
    return autoScore(r) + manualSum
  }

  async function patchSubmission(submissionId: string, patch: { score?: number; grading_status?: string; teacher_comment?: string | null }, examId: string) {
    setGradeBusy(submissionId)
    const res = await fetch('/api/homework/submissions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: submissionId, ...patch }),
    })
    if (!res.ok) toast.error((await res.json().catch(() => ({}))).error ?? t('exams.results.saveFailed'))
    else await openResults(examId)
    setGradeBusy('')
  }
  async function generateQuestions() {
    if (!aiTopic) return
    setAiLoading(true)
    const res = await fetch('/api/ai/generate-exam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: aiTopic, count: aiCount, type: 'mixed' }),
    })
    const data = await res.json()
    if (data.questions) setQuestions(data.questions.map((q: Question, i: number) => ({ ...q, id: String(i + 1), points: 1 })))
    setAiLoading(false)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (questions.length === 0) { toast.warning(t('exams.modal.addAtLeastOne')); return }
    setLoading(true)
    const toCourse = form.target === 'course'
    const res = await fetch('/api/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: form.title,
        ...(toCourse ? { course_id: form.course_id, kind: form.kind } : { group_id: form.group_id }),
        duration_minutes: form.duration_minutes,
        proctoring_enabled: form.proctoring_enabled,
        seb_config_key: form.kind === 'exam' && form.proctoring_enabled ? (form.seb_config_key ?? '').trim() || null : null,
        // datetime-local is the teacher's local time; send an absolute instant.
        due_date: toCourse && form.kind === 'homework' && form.due_date ? new Date(form.due_date).toISOString() : null,
        questions,
      }),
    })
    const data = await res.json()
    if (res.ok) {
      setExams(prev => [toTeacherExamRow(data), ...prev])
      // Arrived from the course builder: go back there to link it to an item.
      if (openFor && toCourse) {
        toast.success(t('exams.modal.createdForCourse'))
        router.push(`/teacher/courses/${form.course_id}`)
      } else {
        router.refresh()
      }
    } else {
      toast.error(data.error ?? t('exams.modal.createFailed'))
    }
    setShowModal(false)
    setQuestions([])
    setLoading(false)
  }

  async function togglePublish(exam: Exam) {
    const res = await fetch('/api/exams', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: exam.id, is_published: !exam.is_published }),
    })
    const data = await res.json()
    if (res.ok) { setExams(prev => prev.map(e => e.id === exam.id ? toTeacherExamRow(data) : e)); router.refresh() }
  }

  async function deleteExam(id: string) {
    if (!(await confirmDialog(t('exams.deleteConfirm')))) return
    const res = await fetch('/api/exams', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (!res.ok) {
      toast.error((await res.json().catch(() => ({}))).error ?? t('exams.modal.deleteFailed'))
      return
    }
    setExams(prev => prev.filter(e => e.id !== id))
    router.refresh()
  }

  function removeQuestion(id: string) {
    setQuestions(prev => prev.filter(q => q.id !== id))
  }

  const markUnit = t('exams.modal.markUnit')
  const qtypeLabels: Record<string, string> = {
    mcq: t('exams.modal.qtypeMcq'),
    true_false: t('exams.modal.qtypeTrueFalse'),
    essay: t('exams.modal.qtypeEssay'),
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-white">{t('exams.title')}</h2>
          <p className="text-slate-400 mt-1">{t('exams.subtitle', { count: exams.length })}</p>
        </div>
        <Button onClick={() => { setForm(blankForm()); setQuestions([]); setSelectedQ(new Set()); setExamFiles([]); setExamFileError(''); setGenMode('topic'); setShowModal(true) }}>
          <Plus className="w-4 h-4" /> {t('exams.newExam')}
        </Button>
      </div>

      {exams.length === 0 ? (
        <div className="text-center py-20 bg-slate-900 border border-slate-800 rounded-xl">
          <ClipboardList className="w-12 h-12 text-slate-600 mx-auto mb-3" />
          <p className="text-slate-400">{t('exams.noExams')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {exams.map(exam => (
            <div key={exam.id} className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <h3 className="text-white font-semibold">{exam.title}</h3>
                    <Badge variant={exam.is_published ? 'green' : 'gray'}>{exam.is_published ? t('exams.published') : t('exams.draft')}</Badge>
                    {exam.proctoring_enabled && <Badge variant="blue"><ShieldCheck className="w-3 h-3 me-1" />{t('exams.proctored')}</Badge>}
                    {exam.assigned_student_id
                      ? <Badge variant="blue"><UserRoundPen className="w-3 h-3 me-1" />{t('exams.individualBadge', { name: exam.assignee?.full_name ?? '—' })}</Badge>
                      : exam.type === 'homework' && <Badge variant="yellow">{t('exams.taskBadge')}</Badge>}
                  </div>
                  <p className="text-slate-400 text-sm flex items-center gap-1.5 flex-wrap">
                    {exam.courses
                      ? <><GraduationCap className="w-3.5 h-3.5" /> <span className="text-slate-300">{exam.courses.title}</span></>
                      : <><Users className="w-3.5 h-3.5" /> <span className="text-slate-300">{exam.groups?.name ?? '—'}</span></>}
                    · {exam.type === 'homework'
                      ? t('exams.taskMetaLine', { questions: exam.question_count, due: exam.ends_at ? t('exams.dueOn', { date: formatDateTime(exam.ends_at, locale) }) : t('exams.noDue') })
                      : t('exams.metaLine', { minutes: exam.duration_minutes, questions: exam.question_count, date: formatDate(exam.created_at, locale) })}
                  </p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <Button variant="ghost" size="sm" onClick={() => openQuestions(exam)} title={t('exams.viewQuestionsTitle')}><FileQuestion className="w-4 h-4" /></Button>
                  <Button variant="secondary" size="sm" onClick={() => openResults(exam.id)}><BarChart2 className="w-4 h-4" /> {t('exams.resultsBtn')}</Button>
                  <Button variant="ghost" size="sm" onClick={() => togglePublish(exam)}>{exam.is_published ? t('lessons.unpublish') : t('lessons.publish')}</Button>
                  <Button variant="ghost" size="sm" onClick={() => deleteExam(exam.id)} className="hover:text-red-400 hover:bg-red-500/10"><Trash2 className="w-4 h-4" /></Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal icon={<ClipboardPenLine size={21} />} open={showModal} onClose={() => setShowModal(false)} title={t('exams.modal.title')} size="xl">
        <div className="space-y-5 max-h-[70vh] overflow-y-auto pe-1">
          <div className="flex rounded-lg border border-slate-700 overflow-hidden w-fit">
            <button type="button" onClick={() => setGenMode('topic')}
              className={`px-4 py-2 text-sm font-medium transition-colors ${genMode === 'topic' ? 'bg-violet-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'}`}>
              {t('exams.modal.fromTopic')}
            </button>
            <button type="button" onClick={() => setGenMode('file')}
              className={`px-4 py-2 text-sm font-medium transition-colors ${genMode === 'file' ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'}`}>
              {t('exams.modal.fromFile')}
            </button>
          </div>

          {genMode === 'topic' ? (
            <div className="bg-violet-500/10 border border-violet-500/20 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-4 h-4 text-violet-400" />
                <span className="text-violet-400 text-sm font-medium">{t('exams.modal.aiGenerator')}</span>
              </div>
              <div className="flex gap-2">
                <input value={aiTopic} onChange={e => setAiTopic(e.target.value)} placeholder={t('exams.modal.topicPlaceholder')} className="flex-1 px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                <input type="number" value={aiCount} onChange={e => setAiCount(Number(e.target.value))} min={5} max={30} className="w-16 px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm text-center focus:outline-none focus:ring-2 focus:ring-violet-500" />
                <Button onClick={generateQuestions} loading={aiLoading} variant="secondary" size="sm">{t('exams.modal.generate')}</Button>
              </div>
            </div>
          ) : (
            <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-blue-400" />
                <span className="text-blue-300 text-sm font-medium">{t('exams.modal.fileGenerator')}</span>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => examFileRef.current?.click()}
                    className="px-3 py-2 rounded-lg border border-blue-500 bg-blue-500/10 text-blue-300 text-sm hover:bg-blue-500/20 transition-colors">
                    <Plus className="w-3.5 h-3.5 inline -mt-0.5" /> {examFiles.length ? t('exams.modal.addMoreFiles') : t('exams.modal.addFiles')}
                  </button>
                  <input ref={examFileRef} type="file" multiple accept=".pptx,.docx,.pdf,.jpg,.jpeg,.png,.webp" className="hidden"
                    onChange={e => {
                      const picked = Array.from(e.target.files ?? [])
                      setExamFiles(prev => {
                        const seen = new Set(prev.map(f => f.name + f.size))
                        return [...prev, ...picked.filter(f => !seen.has(f.name + f.size))].slice(0, 10)
                      })
                      setExamFileError('')
                      e.target.value = ''
                    }} />
                  <input type="number" value={examFileCount} onChange={e => setExamFileCount(Number(e.target.value))} min={1} max={120}
                    title={t('exams.modal.questionCount')}
                    className="w-16 px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <span className="text-slate-500 text-xs">{t('exams.modal.questionUnit')}</span>
                </div>
                {examFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {examFiles.map((f, i) => (
                      <span key={f.name + f.size} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-xs">
                        📄 {f.name}
                        <button type="button" title={t('exams.modal.removeFile')}
                          onClick={() => setExamFiles(prev => prev.filter((_, j) => j !== i))}
                          className="text-slate-500 hover:text-red-400"><X className="w-3 h-3" /></button>
                      </span>
                    ))}
                    <span className="text-slate-600 text-xs self-center">{examFiles.length}/10</span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {(['mcq', 'true_false', 'essay'] as const).map(qt => (
                    <div key={qt} className="flex items-center gap-1.5">
                      <button type="button" onClick={() => toggleExamQType(qt)}
                        className={`px-3 py-1.5 rounded-lg border text-sm transition-colors ${
                          examQTypes.has(qt) ? 'border-blue-500 bg-blue-500/15 text-blue-300' : 'border-slate-700 text-slate-400 hover:border-slate-500'
                        }`}>
                        {examQTypes.has(qt) ? '✓ ' : ''}{qtypeLabels[qt]}
                      </button>
                      {examQTypes.has(qt) && (
                        <>
                          <input type="number" min={1} max={100} value={examTypePoints[qt]}
                            title={`${t('exams.modal.questionGrade')} ${qtypeLabels[qt]}`}
                            onChange={e => setExamTypePoints(p => ({ ...p, [qt]: Math.max(1, Number(e.target.value)) }))}
                            className="w-14 px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm text-center focus:outline-none focus:ring-1 focus:ring-blue-500" />
                          <span className="text-slate-500 text-xs">{markUnit}</span>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-slate-500 text-xs">{t('exams.modal.qtypeHint')}</p>
              </div>

              <textarea value={examFileInstructions} onChange={e => setExamFileInstructions(e.target.value)} rows={2}
                className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm resize-none focus:outline-none focus:ring-1 focus:ring-blue-500"
                placeholder={t('exams.modal.instructionsPlaceholder')} />

              <AiProgress active={examFileLoading} />
              {examFileError && <p className="text-red-400 text-sm">{examFileError}</p>}

              <Button onClick={generateExamFromFile} loading={examFileLoading} disabled={examFiles.length === 0 || examQTypes.size === 0} variant="secondary" size="sm">
                <Sparkles className="w-4 h-4" /> {t('exams.modal.generateFromFile')}
              </Button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input label={t('exams.modal.examTitle')} value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))} required placeholder={t('exams.modal.examTitlePlaceholder')} />
            {courses.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-300">{t('exams.modal.targetLabel')}</label>
                <div className="flex rounded-lg border border-slate-700 overflow-hidden w-fit">
                  {(['group', 'course'] as const).map(target => (
                    <button key={target} type="button" disabled={target === 'group' && groups.length === 0}
                      onClick={() => setForm(p => ({ ...p, target, kind: target === 'group' ? 'exam' : p.kind }))}
                      className={`px-4 py-2 text-sm font-medium transition-colors disabled:opacity-40 ${form.target === target ? 'bg-blue-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'}`}>
                      {target === 'group' ? t('exams.modal.targetGroup') : t('exams.modal.targetCourse')}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              {form.target === 'group' ? (
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-300">{t('exams.modal.groupLabel')}</label>
                  <select value={form.group_id} onChange={e => setForm(p => ({ ...p, group_id: e.target.value }))} className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-300">{t('exams.modal.courseLabel')}</label>
                  <select value={form.course_id} onChange={e => setForm(p => ({ ...p, course_id: e.target.value }))} className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    {courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </div>
              )}
              {form.target === 'course' && (
                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-300">{t('exams.modal.kindLabel')}</label>
                  <select value={form.kind} onChange={e => setForm(p => ({ ...p, kind: e.target.value as Kind }))} className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="exam">{t('exams.modal.kindExam')}</option>
                    <option value="homework">{t('exams.modal.kindTask')}</option>
                  </select>
                </div>
              )}
              {form.kind === 'exam' ? (
                <Input label={t('exams.modal.durationLabel')} type="number" value={form.duration_minutes} onChange={e => setForm(p => ({ ...p, duration_minutes: Number(e.target.value) }))} min={5} />
              ) : (
                <Input label={t('exams.modal.dueDateLabel')} type="datetime-local" value={form.due_date} onChange={e => setForm(p => ({ ...p, due_date: e.target.value }))} />
              )}
            </div>
            {form.target === 'course' && <p className="text-slate-500 text-xs">{t('exams.modal.courseHint')}</p>}
            {form.kind === 'exam' && (
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div onClick={() => setForm(p => ({ ...p, proctoring_enabled: !p.proctoring_enabled }))} className={`relative w-10 h-5 rounded-full transition-colors ${form.proctoring_enabled ? 'bg-blue-600' : 'bg-slate-700'}`}>
                  <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${form.proctoring_enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                </div>
                <span className="text-slate-300 text-sm flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-blue-400" />{t('exams.modal.proctoringLabel')}</span>
              </label>
            )}
            {form.kind === 'exam' && form.proctoring_enabled && (
              <div className="space-y-1">
                <Input label={t('exams.modal.sebLabel')} value={form.seb_config_key ?? ''} dir="ltr"
                  onChange={e => setForm(p => ({ ...p, seb_config_key: e.target.value }))} placeholder={t('exams.modal.sebPlaceholder')} />
                <p className="text-slate-500 text-xs">{t('exams.modal.sebHint')}</p>
              </div>
            )}

            {questions.length > 0 && (
              <div className="space-y-2">
                <p className="text-slate-300 text-sm font-medium">{t('exams.modal.questionsGenerated', { count: questions.length })}</p>

                <div className="flex flex-wrap items-center gap-2 bg-slate-800/60 border border-slate-700 rounded-lg px-3 py-2">
                  <button type="button"
                    onClick={() => setSelectedQ(selectedQ.size === questions.length ? new Set() : new Set(questions.map(q => q.id)))}
                    className="text-xs px-2 py-1 rounded border border-slate-600 text-slate-300 hover:text-white hover:border-slate-400">
                    {selectedQ.size === questions.length ? t('exams.modal.deselectAll') : t('exams.modal.selectAll')}
                  </button>
                  <span className="text-slate-400 text-xs">
                    {selectedQ.size > 0 ? t('exams.modal.selected', { count: selectedQ.size }) : t('exams.modal.selectPrompt')} {t('exams.modal.bulkGrade')}
                  </span>
                  <input type="number" min={1} max={100} value={bulkPts}
                    onChange={e => setBulkPts(Math.max(1, Number(e.target.value)))}
                    className="w-16 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-white text-xs text-center focus:outline-none focus:ring-1 focus:ring-blue-500" />
                  <Button type="button" size="sm" variant="secondary"
                    onClick={() => {
                      const target = selectedQ.size > 0 ? selectedQ : new Set(questions.map(q => q.id))
                      setQuestions(prev => prev.map(x => target.has(x.id) ? { ...x, points: bulkPts } : x))
                    }}>
                    {selectedQ.size > 0 ? t('exams.modal.applyToSelected') : t('exams.modal.applyToAll')}
                  </Button>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {questions.map((q, i) => {
                    const sel = selectedQ.has(q.id)
                    return (
                      <div key={q.id} className={`flex items-start gap-3 rounded-lg p-3 border ${sel ? 'bg-blue-600/10 border-blue-500/40' : 'bg-slate-800 border-transparent'}`}>
                        <input type="checkbox" checked={sel}
                          onChange={() => setSelectedQ(prev => { const n = new Set(prev); if (n.has(q.id)) n.delete(q.id); else n.add(q.id); return n })}
                          className="mt-1 accent-blue-500 shrink-0" />
                        <span className="text-slate-500 text-xs font-mono mt-0.5">{i + 1}.</span>
                        <p className="text-slate-300 text-sm flex-1 line-clamp-2">{q.text}</p>
                        <Badge variant={q.type === 'mcq' ? 'blue' : q.type === 'true_false' ? 'yellow' : 'gray'} className="shrink-0">{q.type}</Badge>
                        <span className="flex items-center gap-1 shrink-0">
                          <input type="number" min={1} max={100} value={q.points}
                            title={t('exams.modal.questionGrade')}
                            onChange={e => {
                              const v = Math.max(1, Number(e.target.value))
                              setQuestions(prev => prev.map(x => x.id === q.id ? { ...x, points: v } : x))
                            }}
                            className="w-14 px-1.5 py-1 rounded bg-slate-900 border border-slate-700 text-white text-xs text-center focus:outline-none focus:ring-1 focus:ring-blue-500" />
                          <span className="text-slate-500 text-xs">{markUnit}</span>
                        </span>
                        <button onClick={() => removeQuestion(q.id)} className="text-slate-500 hover:text-red-400 shrink-0"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    )
                  })}
                </div>
                <p className="text-slate-400 text-xs mt-2">
                  {t('exams.modal.questionsSummary', { count: questions.length })} <span className="text-white font-bold">{questions.reduce((s, q) => s + (q.points || 0), 0)}</span>
                  <span className="text-slate-600"> {t('exams.modal.editHint')}</span>
                </p>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <Button type="button" variant="secondary" onClick={() => setShowModal(false)} className="flex-1">{t('exams.modal.cancel')}</Button>
              <Button type="submit" loading={loading} className="flex-1">{t('exams.modal.createExam', { marks: questions.reduce((s, q) => s + (q.points || 0), 0), unit: markUnit })}</Button>
            </div>
          </form>
        </div>
      </Modal>

      <Modal icon={<ChartColumn size={21} />} open={resultsLoading || !!results} onClose={closeResults} title={t('exams.results.modalTitle')} size="xl">
        {resultsLoading ? (
          <p className="text-slate-500 text-sm py-8 text-center">{t('exams.results.loading')}</p>
        ) : results ? (
          <div className="space-y-4 max-h-[75vh] overflow-y-auto pe-1">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <p className="text-white font-semibold">{results.title}</p>
                <p className="text-slate-400 text-sm flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> {results.group_name}</p>
              </div>
              <div className="ms-auto flex gap-4 text-sm">
                {results.individual && <Badge variant="blue">{t('exams.results.individual')}</Badge>}
                <span className="text-slate-300">{t('exams.results.submittedOf', { submitted: results.submitted_count, total: results.roster_count })}</span>
                <span className="text-slate-500">{t('exams.results.outOfMarks', { marks: results.max_score })}</span>
              </div>
            </div>

            {results.individual && (results.instructions || (results.attachment_urls?.length ?? 0) > 0) && (
              <div className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 space-y-2">
                <p className="text-blue-300 text-xs font-medium">{t('exams.results.sentToStudent')}</p>
                {results.instructions && <p className="text-slate-200 text-sm whitespace-pre-line">{results.instructions}</p>}
                {(results.attachment_urls?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {results.attachment_urls!.map((url, i) => (
                      <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block w-20 h-16 rounded overflow-hidden border border-slate-700">
                        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage */}
                        <img src={url} alt={t('exams.results.attachmentAlt', { n: i + 1 })} className="w-full h-full object-cover" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
            {!results.individual && results.submitted_count > 1 && (
              results.similarity === undefined
                ? <Button variant="secondary" size="sm" disabled={!!pending} onClick={() => openResults(resultsExamId, 'similarity')}>
                    {pending === 'similarity' ? t('exams.results.loading') : t('exams.results.checkSimilarity')}
                  </Button>
                : results.similarity.length
                  ? <SimilarityPanel pairs={results.similarity} />
                  : <p role="status">{t('exams.results.noSimilarity')}</p>
            )}
            {results.results.length === 0 ? (
              <p className="text-slate-500 text-sm py-6 text-center">{t('exams.results.noStudents')}</p>
            ) : (
              <div className="border border-slate-800 rounded-xl">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase tracking-wider">
                      <th className="text-start px-4 py-2.5">{t('exams.results.student')}</th>
                      <th className="text-start px-4 py-2.5">{t('exams.results.score')}</th>
                      <th className="text-start px-4 py-2.5 hidden sm:table-cell">{t('exams.results.submittedHeader')}</th>
                      <th className="text-start px-4 py-2.5">{t('exams.results.status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {results.results.map(r => {
                      const pct = r.submitted && r.score != null ? Math.round((r.score / (r.max_score || 1)) * 100) : null
                      const open = expandedRow === r.student_id
                      const hasManualQ = results.questions.some(q => !isAutoQ(q))
                      return (
                        <>
                          <tr key={r.student_id}
                            onClick={() => {
                              if (!r.submitted || pending === r.student_id) return
                              if (open) setExpandedRow(null)
                              else void openResults(resultsExamId, r)
                            }}
                            className={`hover:bg-slate-800/40 ${r.submitted ? 'cursor-pointer' : ''}`}>
                            <td className="px-4 py-3">
                              <p className="text-white flex items-center gap-1.5">
                                {r.name} {pending === r.student_id && <span role="status">{t('exams.results.loadingAnswer')}</span>}
                                {r.submitted && (open ? <ChevronUp className="w-3.5 h-3.5 text-slate-500" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-500" />)}
                              </p>
                              <p className="text-slate-500 text-xs">{r.email}</p>
                            </td>
                            <td className="px-4 py-3">
                              {!r.submitted ? <span className="text-slate-600">—</span>
                                : r.grading_status === 'published' && r.score != null
                                  ? <span className={`font-bold ${pct! >= 60 ? 'text-emerald-400' : 'text-red-400'}`}>{r.score}/{r.max_score} ({pct}%)</span>
                                  : <span className="text-amber-400 text-xs">{t('exams.results.pending')}</span>}
                            </td>
                            <td className="px-4 py-3 hidden sm:table-cell text-slate-400 text-xs">{r.submitted_at ? formatDateTime(r.submitted_at, locale) : '—'}</td>
                            <td className="px-4 py-3">
                              {!r.submitted ? <Badge variant="gray">{t('exams.results.notSubmitted')}</Badge>
                                : <span className="flex items-center gap-2">
                                    <Badge variant="green">{t('exams.results.submittedBadge')}</Badge>
                                    {r.violations > 0 && <span className="flex items-center gap-1 text-red-400 text-xs"><AlertTriangle className="w-3.5 h-3.5" />{r.violations}</span>}
                                  </span>}
                            </td>
                          </tr>

                          {open && r.submitted && r.submission_id && (
                            <tr key={`${r.student_id}-detail`}>
                              <td colSpan={4} className="px-4 py-4 bg-slate-950/50">
                                <div className="space-y-3">
                                  {results.questions.map((q, qi) => {
                                    const ans = r.answers?.[q.id] ?? ''
                                    const auto = isAutoQ(q)
                                    const correct = auto && isAutoCorrect(q, ans)
                                    return (
                                      <div key={q.id} className="rounded-lg border border-slate-800 p-3 space-y-1.5 text-start">
                                        <div className="flex items-start gap-2">
                                          <span className="text-slate-500 text-xs font-mono mt-0.5">{qi + 1}.</span>
                                          <p className="flex-1 text-slate-200 text-sm">{q.text}</p>
                                          {auto && (correct
                                            ? <span className="flex items-center gap-1 text-emerald-400 text-xs shrink-0"><CheckCircle2 className="w-3.5 h-3.5" />{q.points} {markUnit}</span>
                                            : <span className="flex items-center gap-1 text-red-400 text-xs shrink-0"><XCircle className="w-3.5 h-3.5" />0/{q.points} {markUnit}</span>)}
                                        </div>
                                        <p className="text-sm ps-6">
                                          <span className="text-slate-500">{t('exams.results.studentAnswer')} </span>
                                          <span className={auto ? (correct ? 'text-emerald-300' : 'text-red-300') : 'text-slate-200'} dir="auto">{ans || t('exams.results.noAnswer')}</span>
                                        </p>
                                        {auto && !correct && <p className="text-xs ps-6 text-emerald-400">{t('exams.results.correctAnswer', { answer: q.correct_answer })}</p>}
                                        {r.answer_file_urls?.[q.id] && (
                                          <a href={r.answer_file_urls[q.id]} target="_blank" rel="noopener noreferrer" className="ms-6 block w-40 rounded-lg overflow-hidden border border-slate-700" title={t('exams.results.answerPhoto')}>
                                            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage */}
                                            <img src={r.answer_file_urls[q.id]} alt={t('exams.results.answerPhoto')} className="w-full h-28 object-cover" />
                                          </a>
                                        )}
                                        {!auto && (
                                          <div className="flex items-center gap-2 ps-6">
                                            <label className="text-slate-400 text-xs">{t('exams.results.questionGrade')}</label>
                                            <input type="number" min={0} max={q.points}
                                              value={manualPts[r.submission_id!]?.[q.id] ?? 0}
                                              onChange={e => setManualPts(p => ({
                                                ...p,
                                                [r.submission_id!]: { ...(p[r.submission_id!] ?? {}), [q.id]: Math.max(0, Math.min(q.points, Number(e.target.value))) },
                                              }))}
                                              className="w-20 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-white text-sm text-center focus:outline-none focus:ring-1 focus:ring-blue-500" />
                                            <span className="text-slate-500 text-xs">{t('exams.results.outOf', { max: q.points })}</span>
                                          </div>
                                        )}
                                      </div>
                                    )
                                  })}

                                  <div className="space-y-1.5">
                                    <label className="flex items-center gap-1.5 text-slate-400 text-xs">
                                      <MessageSquareText className="w-3.5 h-3.5" />{t('exams.results.commentLabel')}
                                    </label>
                                    <div className="flex items-start gap-2">
                                      <textarea
                                        value={comments[r.submission_id] ?? r.teacher_comment ?? ''}
                                        onChange={e => setComments(c => ({ ...c, [r.submission_id!]: e.target.value }))}
                                        rows={2} maxLength={8000} placeholder={t('exams.results.commentPlaceholder')}
                                        className="flex-1 px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm resize-y focus:outline-none focus:ring-1 focus:ring-blue-500" />
                                      <Button size="sm" variant="secondary" loading={gradeBusy === r.submission_id}
                                        disabled={comments[r.submission_id] === undefined}
                                        onClick={() => patchSubmission(r.submission_id!, { teacher_comment: comments[r.submission_id!] ?? '' }, resultsExamId)}>
                                        <Save className="w-3.5 h-3.5" />{t('exams.results.saveComment')}
                                      </Button>
                                    </div>
                                    <p className="text-slate-500 text-xs">{t('exams.results.commentHint')}</p>
                                  </div>

                                  <div className="flex items-center gap-3 flex-wrap pt-1">
                                    {!results.individual && results.group_id && (
                                      <Link href={`/teacher/records/${results.group_id}/${r.student_id}?followup=${resultsExamId}`}
                                        className="inline-flex items-center gap-1.5 text-blue-400 hover:text-blue-300 text-sm">
                                        <UserRoundPen className="w-3.5 h-3.5" />{t('exams.results.followUp')}
                                      </Link>
                                    )}
                                    {hasManualQ && (
                                      <>
                                        <span className="text-slate-300 text-sm">
                                          {t('exams.results.finalTotal')} <span className="text-white font-bold">{totalFor(r)} / {r.max_score}</span>
                                          <span className="text-slate-500 text-xs"> {t('exams.results.autoManual', { auto: autoScore(r) })}</span>
                                        </span>
                                        <Button size="sm" loading={gradeBusy === r.submission_id}
                                          onClick={() => patchSubmission(r.submission_id!, { score: totalFor(r), grading_status: 'reviewing' }, resultsExamId)}>
                                          <Save className="w-3.5 h-3.5" /> {t('exams.results.saveGrade')}
                                        </Button>
                                      </>
                                    )}
                                    {r.grading_status !== 'published' ? (
                                      <Button size="sm" variant="secondary" loading={gradeBusy === r.submission_id}
                                        onClick={() => patchSubmission(r.submission_id!, hasManualQ
                                          ? { score: totalFor(r), grading_status: 'published' }
                                          : { grading_status: 'published' }, resultsExamId)}>
                                        <Send className="w-3.5 h-3.5" /> {t('exams.results.publish')}
                                      </Button>
                                    ) : (
                                      <Button size="sm" variant="ghost" loading={gradeBusy === r.submission_id}
                                        onClick={() => patchSubmission(r.submission_id!, { grading_status: 'reviewing' }, resultsExamId)}>
                                        <EyeOff className="w-3.5 h-3.5" /> {t('exams.results.hide')}
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <Modal icon={<ListOrdered size={21} />} open={!!viewQuestions} onClose={() => setViewQuestions(null)} title={viewQuestions ? t('exams.questionsViewer.titlePrefix', { title: viewQuestions.title }) : ''} size="xl">
        {viewQuestions && (
          <div className="space-y-3 max-h-[70vh] overflow-y-auto pe-1">
            <p className="text-slate-400 text-sm">{t('exams.questionsViewer.summary', { count: viewQuestions.questions.length })} <span className="text-white font-bold">{viewQuestions.questions.reduce((s, q) => s + (q.points || 0), 0)}</span></p>
            {viewQuestions.questions.map((q, i) => (
              <div key={q.id} className="rounded-lg border border-slate-800 bg-slate-900 p-4 space-y-2 text-start">
                <div className="flex items-start gap-2">
                  <span className="text-slate-500 text-xs font-mono mt-0.5">{i + 1}.</span>
                  <p className="flex-1 text-white text-sm">{q.text}</p>
                  <Badge variant={q.type === 'mcq' ? 'blue' : q.type === 'true_false' ? 'yellow' : 'gray'}>{q.type}</Badge>
                  <span className="text-slate-500 text-xs shrink-0">{q.points} {markUnit}</span>
                </div>
                {q.options && q.options.length > 0 && (
                  <ul className="ps-6 space-y-1">
                    {q.options.map((opt, j) => (
                      <li key={j} className={`text-sm flex items-center gap-1.5 ${opt === q.correct_answer ? 'text-emerald-400 font-medium' : 'text-slate-400'}`}>
                        {opt === q.correct_answer && <CheckCircle2 className="w-3.5 h-3.5" />}{opt}
                      </li>
                    ))}
                  </ul>
                )}
                {(!q.options || q.options.length === 0) && q.correct_answer && (
                  <p className="ps-6 text-emerald-400 text-sm">{t('exams.results.answerShort', { answer: q.correct_answer })}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  )
}
