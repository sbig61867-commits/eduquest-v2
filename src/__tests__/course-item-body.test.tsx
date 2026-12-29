import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CourseItemBody } from '@/app/(student)/student/courses/[id]/course-player-client'

const read = vi.hoisted(() => vi.fn())
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('@/components/lesson/lesson-view', () => ({ LessonView: ({ content }: { content: string }) => <p>{content}</p> }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => {
      let id: string
      let signal: AbortSignal
      const query = {
        select: () => query,
        eq: (key: string, value: string) => { if (key === 'id') id = value; return query },
        abortSignal: (s: AbortSignal) => { signal = s; return query },
        single: () => read(id, signal),
      }
      return query
    },
  }),
}))

const lesson = (id: string) => <CourseItemBody key={id} item={{ id, title: id, type: 'lesson' }} />

it('cancels a slow previous lesson and ignores a late response', async () => {
  let finish!: (value: unknown) => void
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ data: { body: 'second' } })
  const view = render(lesson('a'))
  expect(read).toHaveBeenCalledExactlyOnceWith('a', expect.anything())
  view.rerender(lesson('b'))
  expect(read.mock.calls[0][1].aborted).toBe(true)
  await screen.findByText('second')
  await act(async () => finish({ data: { body: 'first' } }))
  expect(screen.queryByText('first')).toBeNull()
})

it('allows retry after a network error instead of reporting empty content', async () => {
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { body: 'restored' } })
  render(lesson('c'))
  fireEvent.click(await screen.findByText('actions.retry'))
  await screen.findByText('restored')
})
