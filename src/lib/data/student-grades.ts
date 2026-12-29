import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppealSummary } from '@/components/student/appeal-panel'

interface GradeCard {
  id: string
  title: string
  homework: boolean
  submitted_at: string
  score: number
  max: number | null
  flagged: boolean
  appeal: AppealSummary | null
}

export async function loadGradeCards(db: SupabaseClient) {
  const cards: GradeCard[] = []
  const seen = new Set<string>()
  for (;;) {
    const { data, error } = await db.rpc('get_student_grade_cards', { page_offset: cards.length })
    if (!cards.length && error?.code === 'PGRST202') return null
    if (error || !Array.isArray(data)) throw new Error('Could not load grades')
    for (const row of data.slice(0, 100) as GradeCard[]) {
      if (!row.id || seen.has(row.id) || !Number.isFinite(row.score) || (row.max !== null && !Number.isFinite(row.max))) {
        throw new Error('Inconsistent grade page')
      }
      seen.add(row.id)
      cards.push(row)
    }
    if (data.length <= 100) return cards.map(row => ({
      ...row, pct: row.max && row.max > 0 ? Math.round((row.score / row.max) * 100) : null,
    }))
  }
}
