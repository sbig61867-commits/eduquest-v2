import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  ShareDashboardAnnouncements,
  StudentAnnouncementProvider,
} from '@/components/student/announcement-popup'
import type { StudentAnnouncement } from '@/components/student/announcements-banner'

const { pathname, rpc } = vi.hoisted(() => ({ pathname: vi.fn(), rpc: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: pathname }))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }))
vi.mock('@/components/ui/modal', () => ({
  Modal: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? children : null,
}))
vi.mock('@/components/student/announcements-banner', () => ({
  AnnouncementsBanner: ({ announcements }: { announcements: StudentAnnouncement[] }) =>
    <div>{announcements.map(a => a.title).join(', ')}</div>,
}))

const feed = [{ id: 'a', title: 'Test announcement' }] as StudentAnnouncement[]
const showTimer = () => act(() => vi.advanceTimersByTimeAsync(1200))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  rpc.mockReset().mockResolvedValue({ data: feed, error: null })
  pathname.mockReturnValue('/student/dashboard')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('uses the dashboard response and does not fetch again on navigation', async () => {
  const view = render(
    <StudentAnnouncementProvider><ShareDashboardAnnouncements feed={feed} /></StudentAnnouncementProvider>,
  )
  await showTimer()
  expect(screen.getByText('Test announcement')).toBeInTheDocument()
  pathname.mockReturnValue('/student/exams')
  view.rerender(<StudentAnnouncementProvider><div /></StudentAnnouncementProvider>)
  await showTimer()
  expect(rpc).not.toHaveBeenCalled()
})

it('treats an empty dashboard response as loaded', async () => {
  render(<StudentAnnouncementProvider><ShareDashboardAnnouncements feed={[]} /></StudentAnnouncementProvider>)
  await showTimer()
  expect(rpc).not.toHaveBeenCalled()
})

it('fetches once on direct entry to another student page', async () => {
  pathname.mockReturnValue('/student/exams')
  render(<StudentAnnouncementProvider><div /></StudentAnnouncementProvider>)
  await showTimer()
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_student_announcements')
  expect(screen.getByText('Test announcement')).toBeInTheDocument()
})

it('recovers with the existing RPC when the dashboard read failed', async () => {
  render(<StudentAnnouncementProvider><ShareDashboardAnnouncements feed={null} /></StudentAnnouncementProvider>)
  await showTimer()
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_student_announcements')
  expect(screen.getByText('Test announcement')).toBeInTheDocument()
})
