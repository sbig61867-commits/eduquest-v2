'use client'
import { confirmDialog } from '@/lib/confirm-dialog'

import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/toast'
import { Presentation, Plus, BookOpen, Layers, Users, Pencil, Trash2, Eye, EyeOff,
  GraduationCap, Upload, Sparkles, ChevronDown, ChevronUp, FileText, Check } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import { AiProgress } from '@/components/shared/ai-progress'
import { useTranslations, useLocale } from 'next-intl'
import type { Locale } from '@/i18n/config'

interface Course {
  id: string
  title: string
  description: string | null
  language: string | null
  has_levels: boolean
  is_published: boolean
  created_at: string
  course_levels: { count: number }[]
  course_enrollments: { count: number }[]
}

interface GeneratedLesson { title: string; order: number }
interface GeneratedUnit { name: string; order: number; lessons: GeneratedLesson[] }
interface GeneratedCourse {
  title: string
  description: string
  language: string
  has_levels: boolean
  units: GeneratedUnit[]
}

interface Props {
  initialCourses: Course[]
  teacherId: string
  tenantId: string
}

export function CoursesClient({ initialCourses }: Props) {
  const t = useTranslations('teacher')
  const locale = useLocale() as Locale
  const [courses, setCourses] = useState(initialCourses)
  const [showAdd, setShowAdd] = useState(false)
  const [showPptx, setShowPptx] = useState(false)
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({ title: '', description: '', language: '', has_levels: true })
  const router = useRouter()

  const [pptxStep, setPptxStep] = useState<'upload' | 'preview' | 'confirm'>('upload')
  const [pptxFile, setPptxFile] = useState<File | null>(null)
  const [pptxLoading, setPptxLoading] = useState(false)
  const [pptxError, setPptxError] = useState('')
  const [generatedCourse, setGeneratedCourse] = useState<GeneratedCourse | null>(null)
  const [sourceText, setSourceText] = useState('')
  const [expandedUnits, setExpandedUnits] = useState<Set<number>>(new Set([0]))
  const [creating, setCreating] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    const res = await fetch('/api/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    })
    const data = await res.json()
    if (res.ok) {
      setCourses(prev => [data, ...prev])
      setForm({ title: '', description: '', language: '', has_levels: true })
      setShowAdd(false)
      router.refresh()
    } else {
      toast.error(data.error ?? 'Failed to create course')
    }
    setLoading(false)
  }

  async function togglePublish(course: Course) {
    const res = await fetch('/api/courses', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: course.id, is_published: !course.is_published }),
    })
    const data = await res.json()
    if (res.ok) { setCourses(prev => prev.map(c => c.id === course.id ? data : c)); router.refresh() }
  }

  async function deleteCourse(id: string) {
    if (!(await confirmDialog(t('courses.deleteCourseConfirm')))) return
    const res = await fetch('/api/courses', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (res.ok) { setCourses(prev => prev.filter(c => c.id !== id)); router.refresh() }
  }

  function openPptxModal() {
    setPptxStep('upload')
    setPptxFile(null)
    setPptxError('')
    setGeneratedCourse(null)
    setExpandedUnits(new Set([0]))
    setShowPptx(true)
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null
    setPptxFile(f)
    setPptxError('')
  }

  async function handlePptxUpload() {
    if (!pptxFile) return
    setPptxLoading(true)
    setPptxError('')
    try {
      const fd = new FormData()
      fd.append('file', pptxFile)
      const res = await fetch('/api/ai/generate-course-pptx', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) {
        setPptxError(data.error ?? 'Failed')
      } else {
        setGeneratedCourse(data.course)
        setSourceText(data.sourceText ?? '')
        setPptxStep('preview')
      }
    } catch {
      setPptxError(t('lessonDetail.connectionError'))
    }
    setPptxLoading(false)
  }

  function toggleUnit(idx: number) {
    setExpandedUnits(prev => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  function updateUnitName(idx: number, name: string) {
    if (!generatedCourse) return
    setGeneratedCourse({
      ...generatedCourse,
      units: generatedCourse.units.map((u, i) => i === idx ? { ...u, name } : u),
    })
  }

  function updateLessonTitle(unitIdx: number, lessonIdx: number, title: string) {
    if (!generatedCourse) return
    setGeneratedCourse({
      ...generatedCourse,
      units: generatedCourse.units.map((u, i) =>
        i === unitIdx ? {
          ...u,
          lessons: u.lessons.map((l, j) => j === lessonIdx ? { ...l, title } : l),
        } : u
      ),
    })
  }

  async function handleConfirmCreate() {
    if (!generatedCourse) return
    setCreating(true)
    try {
      const res = await fetch('/api/courses/create-full', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ course: generatedCourse, source_text: sourceText }),
      })
      const data = await res.json()
      if (res.ok) {
        setCourses(prev => [data, ...prev])
        setShowPptx(false)
        setPptxStep('upload')
        setGeneratedCourse(null)
        router.refresh()
      } else {
        toast.error(data.error ?? 'Failed to create course')
      }
    } catch {
      toast.error(t('lessonDetail.connectionError'))
    }
    setCreating(false)
  }

  const STEPS = ['upload', 'preview', 'confirm'] as const
  const stepLabels: Record<string, string> = {
    upload: t('courses.pptxModal.stepUpload'),
    preview: t('courses.pptxModal.stepPreview'),
    confirm: t('courses.pptxModal.stepConfirm'),
  }

  return (
    <div className="academic-page-teacher space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-white">{t('courses.title')}</h2>
          <p className="text-slate-400 mt-1">{t('courses.enrolledCount', { count: courses.length })}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={openPptxModal}>
            <Upload className="w-4 h-4" /> {t('courses.importPptx')}
          </Button>
          <Button onClick={() => setShowAdd(true)}>
            <Plus className="w-4 h-4" /> {t('courses.newCourse')}
          </Button>
        </div>
      </div>

      {/* Course grid */}
      {courses.length === 0 ? (
        <div className="text-center py-20 bg-slate-900 border border-slate-800 rounded-xl">
          <GraduationCap className="w-12 h-12 text-slate-600 mx-auto mb-3" />
          <p className="text-slate-400 mb-1">{t('courses.noCourses')}</p>
          <p className="text-slate-500 text-sm">{t('courses.noCoursesHint')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {courses.map(course => (
            <div key={course.id} className="bg-slate-900 border border-slate-800 rounded-xl p-5 hover:border-slate-700 transition-colors">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 rounded-xl bg-violet-600/20 flex items-center justify-center shrink-0">
                  <GraduationCap className="w-5 h-5 text-violet-400" />
                </div>
                <Badge variant={course.is_published ? 'green' : 'yellow'}>
                  {course.is_published ? t('exams.published') : t('exams.draft')}
                </Badge>
              </div>
              <h3 className="text-white font-semibold mb-1">{course.title}</h3>
              {course.description && (
                <p className="text-slate-400 text-sm mb-2 line-clamp-2">{course.description}</p>
              )}
              <div className="flex items-center gap-3 mb-4 text-xs text-slate-500">
                {course.language && (
                  <span className="flex items-center gap-1"><BookOpen className="w-3 h-3" />{course.language}</span>
                )}
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3" />
                  {course.has_levels ? t('courses.withLevelsBadge') : t('courses.flatBadge')}
                </span>
                <span className="flex items-center gap-1">
                  <Users className="w-3 h-3" />
                  {t('courses.enrolledCount', { count: course.course_enrollments?.[0]?.count ?? 0 })}
                </span>
              </div>
              <p className="text-slate-600 text-xs mb-4">{t('courses.createdAt', { date: formatDate(course.created_at, locale) })}</p>
              <div className="space-y-2 pt-3 border-t border-slate-800">
                <Button className="w-full" onClick={() => router.push(`/teacher/courses/${course.id}`)}>
                  <Pencil className="w-4 h-4" /> {t('courses.buildCourse')}
                </Button>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" className="flex-1" onClick={() => togglePublish(course)}>
                    {course.is_published
                      ? <><EyeOff className="w-3.5 h-3.5" /> {t('lessonDetail.unpublish')}</>
                      : <><Eye className="w-3.5 h-3.5" /> {t('lessonDetail.publish')}</>}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => deleteCourse(course.id)} className="hover:text-red-400 hover:bg-red-500/10">
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Manual create modal */}
      <Modal icon={<BookOpen size={21} />} open={showAdd} onClose={() => setShowAdd(false)} title={t('courses.modal.title')}>
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label={t('courses.modal.nameLabel')}
            value={form.title}
            onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
            required
            placeholder={t('courses.modal.namePlaceholder')}
          />
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-300">{t('courses.modal.descOptLabel')}</label>
            <textarea
              value={form.description}
              onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
              rows={3}
              className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm resize-none"
              placeholder={t('courses.modal.descLabel')}
            />
          </div>
          <Input
            label={t('courses.modal.languageLabel')}
            value={form.language}
            onChange={e => setForm(p => ({ ...p, language: e.target.value }))}
            placeholder={t('courses.modal.languagePlaceholder')}
          />
          <div className="space-y-2">
            <label className="block text-sm font-medium text-slate-300">{t('courses.modal.structureLabel')}</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setForm(p => ({ ...p, has_levels: true }))}
                className={`p-3 rounded-lg border text-start transition-colors ${form.has_levels ? 'border-violet-500 bg-violet-500/10 text-white' : 'border-slate-700 bg-slate-800 text-slate-400 hover:border-slate-600'}`}
              >
                <Layers className="w-4 h-4 mb-1.5 text-violet-400" />
                <p className="text-sm font-medium">{t('courses.withLevelsBadge')}</p>
                <p className="text-xs text-slate-500 mt-0.5">{t('courses.structure.leveled')}</p>
              </button>
              <button
                type="button"
                onClick={() => setForm(p => ({ ...p, has_levels: false }))}
                className={`p-3 rounded-lg border text-start transition-colors ${!form.has_levels ? 'border-blue-500 bg-blue-500/10 text-white' : 'border-slate-700 bg-slate-800 text-slate-400 hover:border-slate-600'}`}
              >
                <BookOpen className="w-4 h-4 mb-1.5 text-blue-400" />
                <p className="text-sm font-medium">{t('courses.flatBadge')}</p>
                <p className="text-xs text-slate-500 mt-0.5">{t('courses.structure.flat')}</p>
              </button>
            </div>
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShowAdd(false)} className="flex-1">{t('courses.modal.cancel')}</Button>
            <Button type="submit" loading={loading} className="flex-1">{t('courses.modal.create')}</Button>
          </div>
        </form>
      </Modal>

      {/* PPTX Import Modal */}
      <Modal icon={<Presentation size={21} />} open={showPptx} onClose={() => { if (!pptxLoading && !creating) setShowPptx(false) }} title={t('courses.pptxModal.title')} size="xl">
        {/* Step indicator */}
        <div className="flex items-center gap-2 mb-6">
          {STEPS.map((step, i) => (
            <div key={step} className="flex items-center gap-2">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors ${
                pptxStep === step ? 'bg-violet-600 text-white' :
                (STEPS.indexOf(pptxStep) > i) ? 'bg-green-600 text-white' :
                'bg-slate-800 text-slate-500'
              }`}>
                {(STEPS.indexOf(pptxStep) > i) ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </div>
              <span className={`text-xs ${pptxStep === step ? 'text-white font-medium' : 'text-slate-500'}`}>
                {stepLabels[step]}
              </span>
              {i < 2 && <div className="w-8 h-px bg-slate-700" />}
            </div>
          ))}
        </div>

        {/* Step 1: Upload */}
        {pptxStep === 'upload' && (
          <div className="space-y-4">
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
                pptxFile ? 'border-violet-500 bg-violet-500/5' : 'border-slate-700 hover:border-slate-600'
              }`}
            >
              {pptxFile ? (
                <div className="flex flex-col items-center gap-2">
                  <FileText className="w-10 h-10 text-violet-400" />
                  <p className="text-white font-medium">{pptxFile.name}</p>
                  <p className="text-slate-500 text-sm">{(pptxFile.size / 1024 / 1024).toFixed(1)} MB · {t('courses.pptxModal.clickToChange')}</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <Upload className="w-10 h-10 text-slate-500" />
                  <p className="text-slate-300 font-medium">{t('courses.pptxModal.drop')}</p>
                  <p className="text-slate-500 text-sm">{t('courses.pptxModal.hint')}</p>
                </div>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pptx,.docx,.pdf"
              className="hidden"
              onChange={handleFileChange}
            />

            {pptxError && (
              <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-4 py-3 text-red-400 text-sm">
                {pptxError}
              </div>
            )}

            <AiProgress active={pptxLoading} />

            <div className="bg-slate-800/60 rounded-lg px-4 py-3 flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-violet-400 mt-0.5 shrink-0" />
              <p className="text-slate-400 text-sm">{t('courses.pptxModal.aiNote')}</p>
            </div>

            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setShowPptx(false)} className="flex-1">{t('courses.pptxModal.cancel')}</Button>
              <Button
                onClick={handlePptxUpload}
                loading={pptxLoading}
                disabled={!pptxFile}
                className="flex-1"
              >
                <Sparkles className="w-4 h-4" />
                {pptxLoading ? t('courses.pptxModal.generating') : t('courses.pptxModal.stepConfirm')}
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: Preview & Edit */}
        {pptxStep === 'preview' && generatedCourse && (
          <div className="space-y-4 max-h-[65vh] overflow-y-auto pe-1">
            <div className="bg-green-500/10 border border-green-500/20 rounded-lg px-4 py-3 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-green-400 shrink-0" />
              <p className="text-green-400 text-sm">{t('courses.pptxModal.review')}</p>
            </div>

            <div className="space-y-3">
              <Input
                label={t('courses.pptxModal.nameLabel')}
                value={generatedCourse.title}
                onChange={e => setGeneratedCourse({ ...generatedCourse, title: e.target.value })}
              />
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-300">{t('courses.pptxModal.descLabel')}</label>
                <textarea
                  value={generatedCourse.description}
                  onChange={e => setGeneratedCourse({ ...generatedCourse, description: e.target.value })}
                  rows={2}
                  className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="flex gap-3 text-sm text-slate-400">
                <span className="flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" /> {generatedCourse.language}
                </span>
                <span className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> {t('courses.pptxModal.unitsCount', { count: generatedCourse.units.length })}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-300">{t('courses.pptxModal.unitsLabel')}</p>
              {generatedCourse.units.map((unit, ui) => (
                <div key={ui} className="bg-slate-800/50 border border-slate-700 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleUnit(ui)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-start hover:bg-slate-800 transition-colors"
                  >
                    <span className="w-6 h-6 rounded-full bg-violet-600/20 text-violet-400 text-xs flex items-center justify-center font-bold shrink-0">
                      {ui + 1}
                    </span>
                    <span className="text-white text-sm font-medium flex-1">{unit.name}</span>
                    <span className="text-slate-500 text-xs">{t('courses.pptxModal.lessonsCount', { count: unit.lessons.length })}</span>
                    {expandedUnits.has(ui) ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                  </button>

                  {expandedUnits.has(ui) && (
                    <div className="px-4 pb-3 space-y-2 border-t border-slate-700 pt-3">
                      <input
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm focus:outline-none focus:ring-1 focus:ring-violet-500"
                        value={unit.name}
                        onChange={e => updateUnitName(ui, e.target.value)}
                        placeholder={t('courses.pptxModal.unitNamePlaceholder')}
                      />
                      {unit.lessons.map((lesson, li) => (
                        <input
                          key={li}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
                          value={lesson.title}
                          onChange={e => updateLessonTitle(ui, li, e.target.value)}
                          placeholder={t('courses.pptxModal.lessonPlaceholder', { n: li + 1 })}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex gap-3 pt-2 sticky bottom-0 bg-slate-900 pb-1">
              <Button variant="secondary" onClick={() => setPptxStep('upload')} className="flex-1">{t('courses.pptxModal.back')}</Button>
              <Button onClick={() => setPptxStep('confirm')} className="flex-1">
                <Check className="w-4 h-4" /> {t('courses.pptxModal.confirm')}
              </Button>
            </div>
          </div>
        )}

        {/* Step 3: Confirm */}
        {pptxStep === 'confirm' && generatedCourse && (
          <div className="space-y-5">
            <div className="bg-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="text-white font-bold text-lg">{generatedCourse.title}</h3>
              <p className="text-slate-400 text-sm">{generatedCourse.description}</p>
              <div className="flex gap-4 text-sm">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-violet-400" />
                  {t('courses.pptxModal.unitsCount', { count: generatedCourse.units.length })}
                </span>
                <span className="text-slate-400 flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-blue-400" />
                  {t('courses.pptxModal.lessonsTotal', { count: generatedCourse.units.reduce((s, u) => s + u.lessons.length, 0) })}
                </span>
              </div>
            </div>

            <p className="text-slate-400 text-sm text-center">{t('courses.pptxModal.willCreate')}</p>

            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setPptxStep('preview')} className="flex-1">{t('courses.pptxModal.back')}</Button>
              <Button onClick={handleConfirmCreate} loading={creating} className="flex-1">
                <GraduationCap className="w-4 h-4" />
                {creating ? t('courses.pptxModal.creating') : t('courses.pptxModal.create')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
