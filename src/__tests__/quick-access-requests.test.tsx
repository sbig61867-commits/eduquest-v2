import { fireEvent, render, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { StudentQuickAccessPanel } from '@/components/student/quick-access-panel'

const { from, preview } = vi.hoisted(() => ({ from: vi.fn(), preview: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from }) }))
vi.mock('@/lib/data/student-exams', () => ({ loadExamPreview: preview }))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }))
let id = 'student-one'
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (select: (state: { user: { id: string } }) => string) => select({ user: { id } }),
}))

it('starts independent reads together and isolates the result by student', async () => {
  let finish!: () => void
  const pending = new Promise(resolve => { finish = () => resolve({ data: [] }) })
  from.mockImplementation(() => {
    const query = { select: () => query, eq: () => query, limit: () => query, then: pending.then.bind(pending) }
    return query
  })
  preview.mockResolvedValue({ data: [{ id: 'e', title: 'Exam one' }] })
  const view = render(<StudentQuickAccessPanel />)
  expect(from).not.toHaveBeenCalled()
  const toggle = view.getByTitle('open')
  fireEvent.click(toggle)
  expect(from).toHaveBeenCalledTimes(2)
  expect(preview).toHaveBeenCalledTimes(1)
  fireEvent.click(toggle)
  fireEvent.click(toggle)
  finish()
  await waitFor(() => expect(view.getByText('Exam one')).toBeTruthy())
  fireEvent.click(toggle)
  fireEvent.click(toggle)
  expect(from).toHaveBeenCalledTimes(2)
  expect(preview).toHaveBeenCalledTimes(1)
  id = 'student-two'
  view.rerender(<StudentQuickAccessPanel />)
  expect(view.queryByText('Exam one')).toBeNull()
})
