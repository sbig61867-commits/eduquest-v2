import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

it('does not transfer submission answers or proctoring data to the exam list', () => {
  const source = readFileSync('src/app/(student)/student/exams/page.tsx', 'utf8')
  const loader = readFileSync('src/lib/data/student-exams.ts', 'utf8').split('export async function loadExamStatuses')[1]
  expect(source).toContain('loadExamStatuses(supabase, studentId)')
  expect(loader).toContain("'exam_id, status, score, max_score, grading_status, teacher_comment'")
  expect(loader).not.toMatch(/answers|proctoring_events|select\(['"]\*/)
  expect(source).not.toContain("select('*')")
  expect(source).not.toContain('answers')
  expect(source).not.toContain('proctoring_events')
})

const mock = vi.hoisted(() => ({ rpc: vi.fn(async () => ({ error: { code: 'PGRST202' } })), from: vi.fn(), sign: vi.fn(async (rows: unknown[]) => rows) }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mock, getAuthUser: async () => ({ id: 's' }) }))
vi.mock('@/lib/settings', () => ({ getExamPolicies: async () => ({}) }))
vi.mock('@/lib/exam-files', () => ({ withSignedAttachments: mock.sign }))
vi.mock('@/app/(student)/student/exams/exams-client', () => ({ StudentExamsClient: () => null }))
vi.mock('@/lib/data/student-exams', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/data/student-exams')>(),
  loadStudentExamList: async () => ({
    data: ['done', 'pending', 'retry', 'new'].map(id => ({ id, title: id, attachments: ['private'], instructions: 'hidden' })),
  }),
}))
import Page from '@/app/(student)/student/exams/page'

function page(failed = '') {
  mock.from.mockImplementation((table: string) => ({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: async () => {
      if (failed === table) return { error: { code: 'offline' }, data: null }
      const data = table === 'exam_retake_permissions' ? [{ exam_id: 'retry' }]
        : ['done', 'pending', 'retry', 'archived'].map(exam_id => ({
          exam_id, grading_status: exam_id === 'pending' ? 'pending' : 'published',
          score: 7, max_score: 10, teacher_comment: 'review',
        }))
      return { data, count: data.length }
    },
  }))
  return Page({ searchParams: Promise.resolve({ open: 'done' }) })
}

it('signs only available exams and returns published results without private files', async () => {
  const { props } = await page()
  expect(mock.sign.mock.calls[0][0]).toMatchObject([{ id: 'retry' }, { id: 'new' }])
  expect(props.completedExams).toMatchObject([{ id: 'done' }, { id: 'pending' }])
  expect(JSON.stringify(props.completedExams)).not.toMatch(/private|instructions|attachments/)
  expect(props.submissions).toMatchObject([
    { exam_id: 'done', score: 7, teacher_comment: 'review' },
    { exam_id: 'pending', score: null, max_score: null, teacher_comment: null },
    { exam_id: 'retry', score: null, teacher_comment: null },
  ])
})

it.each(['exam_submissions', 'exam_retake_permissions'])('stops before signing when %s fails', async table => {
  mock.sign.mockClear()
  await expect(page(table)).rejects.toThrow('Could not verify exam status')
  expect(mock.sign).not.toHaveBeenCalled()
})

it('uses one card request without fetching previous answers or separate statuses', async () => {
  mock.from.mockClear()
  mock.rpc.mockResolvedValueOnce({ data: [
    { id: 'started', state: 'available' },
    { id: 'done', state: 'completed', grading_status: 'published', score: 9 },
    { id: 'pending', state: 'completed', grading_status: 'pending', score: 5 },
  ] } as never)
  const { props } = await Page({ searchParams: Promise.resolve({}) })
  expect(mock.from).not.toHaveBeenCalled()
  expect(props.availableExams).toMatchObject([{ id: 'started' }])
  expect(props.submissions).toMatchObject([{ score: 9 }, { score: null }])
})
