import { beforeEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/exams/results/route'

const mocks = vi.hoisted(() => ({
  from: vi.fn(), member: vi.fn(), sign: vi.fn(), compare: vi.fn(),
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/api-error', () => ({ apiErr: async (error: string) => ({ error }) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'teacher' } } }) } }),
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: mocks.from }) }))
vi.mock('@/lib/exam-files', () => ({ signFileMap: mocks.sign, signExamFiles: async () => [] }))
vi.mock('@/lib/answer-similarity', () => ({ findSimilarPairs: mocks.compare }))
vi.mock('@/lib/exam-roster', () => ({
  isOnExamRoster: mocks.member,
  examRoster: async () => [{ student_id: 'a', users: { full_name: 'A' } }],
}))

const get = (query = '') => GET(new Request('https://example.invalid/api/exams/results?exam_id=e' + query))
const submission = { id: 's', student_id: 'a', status: 'submitted', answers: { q: 'answer' }, answer_files: { q: 'photo' } }
const eq = vi.fn()
const select = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  mocks.member.mockResolvedValue(true)
  mocks.sign.mockResolvedValue({ q: 'signed' })
  mocks.compare.mockReturnValue([])
  mocks.from.mockImplementation(() => {
    const query = {
      eq, select, order: () => query,
      single: async () => ({ data: { teacher_id: 'teacher', questions: [] } }),
      maybeSingle: async () => ({ data: submission }),
      range: async () => ({ data: [submission] }),
      data: [submission],
    }
    eq.mockReturnValue(query)
    select.mockReturnValue(query)
    return query
  })
})

it('lists results without reading answers, signing photos or comparing submissions', async () => {
  const body = await (await get()).json()
  expect(body.results[0].submitted).toBe(true)
  expect(body.results[0]).not.toHaveProperty('answers')
  expect(select.mock.calls[1][0]).not.toMatch(/answers|answer_files|\*/)
  expect(mocks.sign).not.toHaveBeenCalled()
  expect(mocks.compare).not.toHaveBeenCalled()
})

it('reads only the selected submitted attempt after checking membership', async () => {
  const body = await (await get('&student_id=a')).json()
  expect(mocks.member).toHaveBeenCalledOnce()
  expect(eq).toHaveBeenCalledWith('exam_id', 'e')
  expect(eq).toHaveBeenCalledWith('student_id', 'a')
  expect(eq).toHaveBeenCalledWith('status', 'submitted')
  expect(body.results).toHaveLength(1)
  expect(body.results[0].answer_file_urls.q).toBe('signed')
})

it('rejects a student outside the roster before reading submissions', async () => {
  mocks.member.mockResolvedValueOnce(false)
  expect((await get('&student_id=b')).status).toBe(403)
  expect(mocks.from).not.toHaveBeenCalledWith('exam_submissions')
})

it('rejects another teacher before accessing the roster', async () => {
  mocks.from.mockReturnValueOnce({ select: () => ({ eq: () => ({ single: async () => ({ data: { teacher_id: 'other' } }) }) }) })
  expect((await get('&student_id=a')).status).toBe(403)
  expect(mocks.member).not.toHaveBeenCalled()
})

it('returns only similarity findings on explicit request', async () => {
  expect(await (await get('&similarity=1')).json()).toEqual({ similarity: [] })
  expect(mocks.compare).toHaveBeenCalledOnce()
  expect(mocks.sign).not.toHaveBeenCalled()
})

it('omits repeated questions during review and skips photo signing for text composition', async () => {
  const review = await (await get('&student_id=a')).json()
  expect(review).not.toHaveProperty('questions')
  expect(select.mock.calls[0][0]).not.toContain('questions')
  mocks.sign.mockClear()
  const compose = await (await get('&student_id=a&compose=1')).json()
  expect(compose.questions).toEqual([])
  expect(compose.results[0].answers.q).toBe('answer')
  expect(mocks.sign).not.toHaveBeenCalled()
})
