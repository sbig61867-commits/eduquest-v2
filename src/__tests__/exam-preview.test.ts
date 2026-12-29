import { expect, it, vi } from 'vitest'
import { loadExamPreview } from '@/lib/data/student-exams'

it.each([['quick', 5], ['assistant', 50]] as const)('bounds the %s preview before transfer', async (surface, size) => {
  const chain = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [{ id: 'e' }] }),
  }
  const rpc = vi.fn((name: string) => name === 'get_student_exam_preview' ? { error: { code: 'PGRST202' } } : chain)
  expect((await loadExamPreview({ rpc } as never, surface)).data).toEqual([{ id: 'e' }])
  expect(rpc).toHaveBeenCalledWith('get_student_exam_list')
  expect(chain.limit).toHaveBeenCalledExactlyOnceWith(size)
  expect(chain.select).toHaveBeenCalledExactlyOnceWith('id, title, type, is_published, starts_at, ends_at, lesson_id')
  expect(chain.eq).toHaveBeenCalledExactlyOnceWith('is_published', true)
  chain.limit.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } } as never)
  expect(await loadExamPreview({ rpc } as never, surface)).toEqual({ data: [], error: { message: 'unavailable' } })
})

it.each([['quick', 5], ['assistant', 50], ['chat', 20]] as const)('uses a bounded %s RPC and never bypasses denial', async (surface, size) => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: [{ id: 'exam' }] }).mockResolvedValue({ error: { code: '42501' } })
  expect((await loadExamPreview({ rpc } as never, surface)).data).toEqual([{ id: 'exam' }])
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_student_exam_preview', { requested_limit: size })
  expect((await loadExamPreview({ rpc } as never, surface)).data).toEqual([])
  expect(rpc).toHaveBeenCalledTimes(2)
})
