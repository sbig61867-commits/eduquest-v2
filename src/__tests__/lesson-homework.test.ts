import { expect, it, vi } from 'vitest'
import { loadLessonHomework } from '@/lib/data/student-exams'

it('limits the compatibility path to current lessons and the signed-in student', async () => {
  const chain = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: [{ id: 'hw', lesson_id: 'l' }] }),
    limit: vi.fn().mockResolvedValue({ data: [{ exam_id: 'hw' }] }),
  }
  const rpc = vi.fn().mockResolvedValueOnce({ error: { code: 'PGRST202' } }).mockReturnValue(chain)
  const db = { rpc, from: () => chain }
  const rows = await loadLessonHomework(db as never, ['l'], 's')
  expect(chain.eq).toHaveBeenCalledWith('type', 'homework')
  expect(chain.in).toHaveBeenCalledWith('lesson_id', ['l'])
  expect(chain.eq).toHaveBeenCalledWith('student_id', 's')
  expect(chain.in).toHaveBeenCalledWith('exam_id', ['hw'])
  expect(rows.get('l')?.[0].submitted).toBe(true)
})

it('skips empty pages and scopes one request to the displayed lessons', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: [{ id: 'hw', lesson_id: 'a', submitted: true }] })
  await loadLessonHomework({ rpc } as never, [], 's')
  const rows = await loadLessonHomework({ rpc } as never, ['a', 'a', 'b'], 's')
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_student_lesson_homework', { lesson_ids: ['a', 'b'], page_offset: 0 })
  expect(rows.get('a')?.[0].submitted).toBe(true)
  expect(rows.has('b')).toBe(false)
})

it('reads overflow once and rejects incomplete or unrelated results', async () => {
  const data = Array.from({ length: 101 }, (_, i) => ({ id: String(i), lesson_id: 'a' }))
  const rpc = vi.fn().mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: data.slice(100) })
  const read = () => loadLessonHomework({ rpc } as never, ['a'], 's')
  expect((await read()).get('a')).toHaveLength(101)
  expect(rpc.mock.calls[1][1].page_offset).toBe(100)
  rpc.mockResolvedValueOnce({ data: [{ id: 'x', lesson_id: 'b' }] })
  await expect(read()).rejects.toThrow()
  rpc.mockResolvedValueOnce({ error: { message: 'offline' } })
  await expect(read()).rejects.toThrow()
})
