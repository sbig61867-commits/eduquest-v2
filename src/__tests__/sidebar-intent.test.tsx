import { act, render, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Sidebar } from '@/components/shared/sidebar'

const prefetch = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({
  usePathname: () => '/student/dashboard',
  useRouter: () => ({ prefetch }),
}))
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }))
vi.mock('@/lib/sign-out', () => ({ signOutAndLeave: vi.fn() }))

function mount() {
  vi.useFakeTimers()
  const view = render(<Sidebar items={[
    { href: '/student/dashboard', label: 'Home', icon: 'LayoutDashboard' },
    { href: '/student/grades', label: 'Grades', icon: 'BookOpen' },
  ]} />)
  const link = view.container.querySelector('a[href="/student/grades"]')!

  return { ...view, link }
}

afterEach(() => { vi.useRealTimers(); prefetch.mockClear() })

it('warms only once when one gesture triggers touch, hover and focus', () => {
  const { link } = mount()
  fireEvent.touchStart(link)
  fireEvent.mouseEnter(link)
  fireEvent.focus(link)
  expect(prefetch).toHaveBeenCalledExactlyOnceWith('/student/grades')
  act(() => { vi.advanceTimersByTime(1100) })
  fireEvent.mouseEnter(link)
  expect(prefetch).toHaveBeenCalledTimes(2)
})

it('skips the current page', () => {
  const { container } = mount()
  fireEvent.focus(container.querySelector('a[href="/student/dashboard"]')!)
  expect(prefetch).not.toHaveBeenCalled()
})
