import { afterEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadDashboardSummary } from '@/lib/data/student-dashboard'

afterEach(() => { vi.unstubAllEnvs() })

it('keeps the original path before rollout and when the RPC is missing', async () => {
  const rpc = vi.fn().mockResolvedValue({ error: { code: 'PGRST202' } })
  const db = { rpc } as unknown as SupabaseClient
  vi.stubEnv('STUDENT_DASHBOARD_SUMMARY', 'off')
  expect(await loadDashboardSummary(db)).toBeNull()
  expect(rpc).not.toHaveBeenCalled()
  vi.stubEnv('STUDENT_DASHBOARD_SUMMARY', 'on')
  expect(await loadDashboardSummary(db)).toBeNull()
})

it('preserves totals and shows only eligible scores from the summary', async () => {
  vi.stubEnv('STUDENT_DASHBOARD_SUMMARY', 'on')
  const data = {
    exams: 130, submissions: 27, lessonCount: 88, lessons: [],
    announcements: [{ id: 'targeted', interested: true }],
    grades: [
      { id: 'pending', type: 'exam', has_manual_questions: true },
      { id: 'unknown', type: 'exam' },
      { id: 'homework', type: 'homework', has_manual_questions: false },
      { id: 'auto', type: 'exam', has_manual_questions: false },
      { id: 'archived', type: null, grading_status: 'published' },
    ],
  }
  const rpc = vi.fn().mockResolvedValue({ data, error: null })
  const summary = await loadDashboardSummary({ rpc } as unknown as SupabaseClient)
  expect(summary).toMatchObject({ exams: 130, submissions: 27, lessonCount: 88 })
  expect(summary?.grades.map(g => g.id)).toEqual(['auto', 'archived'])
  expect(summary?.announcements).toEqual(data.announcements)
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_student_dashboard_summary')
})
