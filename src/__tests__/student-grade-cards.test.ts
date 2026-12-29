import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { VIOLATION_TYPES } from '@/lib/proctoring-events'
import { loadGradeCards } from '@/lib/data/student-grades'

it('keeps the database flag aligned with appeal eligibility', () => {
  const sql = readFileSync('supabase/student_grade_cards_migration.sql', 'utf8')
  const types = sql.split("ev->>'type' IN (")[1].split(')')[0].match(/[a-z_]+/g)
  expect(types).toEqual([...VIOLATION_TYPES])
  expect(sql).toContain('a.student_id = f.student_id')
  expect(sql).toContain('a.tenant_id = f.tenant_id')
})

it('preserves percentages and appeal details across page boundaries', async () => {
  const data = Array.from({ length: 101 }, (_, i) => ({ id: String(i), score: 2, max: 3, appeal: { id: 'a' } }))
  const rpc = vi.fn().mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: data.slice(100) })
  const rows = await loadGradeCards({ rpc } as never)
  expect(rows).toHaveLength(101)
  expect(rows?.[100]).toMatchObject({ pct: 67, appeal: { id: 'a' } })
  expect(rpc).toHaveBeenLastCalledWith('get_student_grade_cards', { page_offset: 100 })
})

it('only falls back for a missing function and never reports a partial average', async () => {
  const rpc = vi.fn().mockResolvedValue({ error: { code: 'PGRST202' } })
  const read = () => loadGradeCards({ rpc } as never)
  expect(await read()).toBeNull()
  rpc.mockResolvedValueOnce({ error: { code: 'offline' } })
  await expect(read()).rejects.toThrow()
  rpc.mockResolvedValueOnce({ data: Array.from({ length: 101 }, (_, i) => ({ id: String(i), score: 1, max: 1 })) })
  await expect(read()).rejects.toThrow()
})

it('does not invent a percentage for an unknown maximum', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: [{ id: 'archived', score: 70, max: null }] })
  expect(await loadGradeCards({ rpc } as never)).toMatchObject([{ score: 70, pct: null }])
})
