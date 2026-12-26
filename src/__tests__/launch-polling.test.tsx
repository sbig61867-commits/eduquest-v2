import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TenantWatcher } from '@/components/shared/tenant-watcher'
import { NotificationBell } from '@/components/shared/notification-bell'
import { signOutAndLeave } from '@/lib/sign-out'

vi.mock('@/lib/sign-out', () => ({ signOutAndLeave: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }))
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, notifications: [] })))
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

it('preserves the session offset across polls and stops on unmount', async () => {
  const view = render(<TenantWatcher />)
  await tick(6999)
  expect(fetch).not.toHaveBeenCalled()
  await tick(180000)
  expect(fetch).toHaveBeenCalledTimes(1)
  await tick(1)
  expect(fetch).toHaveBeenCalledTimes(2)
  view.unmount()
  await tick(180000)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('still signs out disabled accounts', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: false, reason: 'user_disabled' }))
  render(<TenantWatcher />)
  await tick(7000)
  expect(signOutAndLeave).toHaveBeenCalledWith('/login?reason=user_disabled')
})

it('does not repeat an early bell read and keeps refreshing later', async () => {
  const view = render(<NotificationBell />)
  fireEvent.click(view.getByRole('button'))
  await tick(7500)
  expect(fetch).toHaveBeenCalledTimes(1)
  await tick(300000)
  expect(fetch).toHaveBeenCalledTimes(2)
})
