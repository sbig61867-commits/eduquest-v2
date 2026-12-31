'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ListChecks, Star, ClipboardList } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'

import type { PendingSurvey } from '@/lib/data/student-dashboard'

// null means no pending survey. Only older dashboards omit the field.
export function SurveyCard({ initialSurvey }: { initialSurvey?: PendingSurvey | null }) {
  const t = useTranslations('student.widgets.survey')
  const [fallback, setSurvey] = useState<PendingSurvey | null>(null)
  const survey = initialSurvey === undefined ? fallback : initialSurvey
  const [open, setOpen] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [loading, setLoading] = useState(false)

  const [easeRating, setEaseRating] = useState(0)
  const [preferPlatform, setPreferPlatform] = useState<boolean | null>(null)
  const [recommend, setRecommend] = useState<boolean | null>(null)
  const [bestFeature, setBestFeature] = useState('')
  const [problemFaced, setProblemFaced] = useState('')
  const [comment, setComment] = useState('')

  useEffect(() => {
    if (initialSurvey !== undefined) return
    fetch('/api/surveys/respond').then(r => r.json()).then(d => setSurvey(d.survey ?? null)).catch(() => setSurvey(null))
  }, [initialSurvey])

  async function submit() {
    if (!survey || easeRating === 0 || preferPlatform === null || recommend === null) {
      toast.error(t('answerAll')); return
    }
    setLoading(true)
    const res = await fetch('/api/surveys/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        survey_id: survey.id, ease_rating: easeRating, prefer_platform: preferPlatform,
        recommend, best_feature: bestFeature, problem_faced: problemFaced, comment,
      }),
    })
    const data = await res.json()
    setLoading(false)
    if (!res.ok) { toast.error(data.error ?? t('sendFailed')); return }
    setSubmitted(true)
    setOpen(false)
  }

  if (!survey || submitted) return null

  return (
    <>
      <div className="bg-gradient-to-l from-blue-600/20 to-blue-600/5 border border-blue-500/30 rounded-xl p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-600/20 flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5 text-blue-400" />
          </div>
          <div>
            <p className="text-white font-semibold text-sm">{t('cardTitle')}</p>
            <p className="text-slate-400 text-xs mt-0.5">{t('cardSubtitle', { group: survey.groupName })}</p>
          </div>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>{t('start')}</Button>
      </div>

      <Modal icon={<ListChecks size={21} />} open={open} onClose={() => setOpen(false)} title={t('modalTitle')}>
        <div className="student-feedback space-y-5">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">{t('ease')}</label>
            <div className="rating-scale">
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} type="button" aria-label={`${t('ease')} ${n}/5`} aria-pressed={easeRating === n} onClick={() => setEaseRating(n)}>
                  <Star className={`w-7 h-7 ${n <= easeRating ? 'fill-amber-400 text-amber-400' : 'text-fg-2'}`} />
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">{t('prefer')}</label>
            <div className="flex gap-2">
              <Button type="button" size="sm" aria-pressed={preferPlatform === true} variant={preferPlatform === true ? 'primary' : 'secondary'} onClick={() => setPreferPlatform(true)}>{t('yes')}</Button>
              <Button type="button" size="sm" aria-pressed={preferPlatform === false} variant={preferPlatform === false ? 'primary' : 'secondary'} onClick={() => setPreferPlatform(false)}>{t('no')}</Button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">{t('recommend')}</label>
            <div className="flex gap-2">
              <Button type="button" size="sm" aria-pressed={recommend === true} variant={recommend === true ? 'primary' : 'secondary'} onClick={() => setRecommend(true)}>{t('yes')}</Button>
              <Button type="button" size="sm" aria-pressed={recommend === false} variant={recommend === false ? 'primary' : 'secondary'} onClick={() => setRecommend(false)}>{t('no')}</Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-300">{t('bestFeature')}</label>
            <input
              aria-label={t('bestFeature')} value={bestFeature} onChange={e => setBestFeature(e.target.value)} maxLength={500}
              className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              placeholder={t('bestFeaturePlaceholder')}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-300">{t('problem')}</label>
            <input
              aria-label={t('problem')} value={problemFaced} onChange={e => setProblemFaced(e.target.value)} maxLength={500}
              className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              placeholder={t('optional')}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-300">{t('comment')}</label>
            <textarea
              aria-label={t('comment')} value={comment} onChange={e => setComment(e.target.value)} rows={3} maxLength={1000}
              className="w-full px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm resize-none"
            />
          </div>

          <Button onClick={submit} loading={loading} className="w-full">{t('submit')}</Button>
        </div>
      </Modal>
    </>
  )
}
