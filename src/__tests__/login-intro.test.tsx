import { afterEach, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import auth from '@/messages/en/auth.json'
import LoginPage from '@/app/(auth)/login/page'
import { LoginIntroProvider, useHasLoginIntro } from '@/components/shared/login-intro'

const { replace, signInWithPassword } = vi.hoisted(() => ({
  replace: vi.fn(), signInWithPassword: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/public/auth-top-bar', () => ({ AuthTopBar: () => null }))
vi.mock('@/components/shared/turnstile', () => ({ Turnstile: () => null }))
vi.mock('@/components/shared/auth-provider', () => ({ startLoginProfile: () => () => null }))
vi.mock('@/components/shared/brand-intro', () => ({
  BrandIntro: ({ accountId }: { accountId: string }) => <span>{accountId}</span>,
}))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithPassword } }) }))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks() })

function Dashboard() {
  return useHasLoginIntro() ? null : <span>fallback</span>
}

function submit(overrides = {}, enabled = true) {
  vi.stubEnv('NEXT_PUBLIC_BRAND_INTRO', enabled ? 'on' : 'off')
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const app_metadata = { user_role: 'student', is_active: true, tenant_id: 'school', ...overrides }
  signInWithPassword.mockResolvedValue({ data: { session: {}, user: { id: 'current-user', app_metadata } } })
  const tree = (dashboard: boolean) => (
    <NextIntlClientProvider locale="en" messages={{ auth }}>
      <LoginIntroProvider>{dashboard ? <Dashboard /> : <LoginPage />}</LoginIntroProvider>
    </NextIntlClientProvider>
  )
  const view = render(tree(false))
  fireEvent.submit(view.container.querySelector('form')!)
  return { view, navigate: () => view.rerender(tree(true)) }
}

it('starts before navigation completes and retains one welcome across the transition', async () => {
  const { view, navigate } = submit()
  const welcome = await view.findByText('current-user')
  expect(replace).toHaveBeenCalledWith('/student/dashboard')
  navigate()
  expect(view.getByText('current-user')).toBe(welcome)
  expect(view.queryByText('fallback')).toBeNull()
})

it.each([
  [{ is_active: false }, true, '/student/dashboard'],
  [{ tenant_id: null }, true, '/student/dashboard'],
  [{ must_change_password: true }, true, '/change-password'],
  [{}, false, '/student/dashboard'],
] as const)('keeps guarded navigation for %o with intro enabled=%s', async (claims, enabled, path) => {
  const { view } = submit(claims, enabled)
  await waitFor(() => expect(replace).toHaveBeenCalledWith(path))
  expect(view.queryByText('current-user')).toBeNull()
})

it('keeps credentials entered before the submit button becomes ready', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  signInWithPassword.mockResolvedValue({ data: {}, error: { message: 'demo' } })
  const tree = (
    <NextIntlClientProvider locale="en" messages={{ auth }}>
      <LoginIntroProvider><LoginPage /></LoginIntroProvider>
    </NextIntlClientProvider>
  )
  const container = document.body.appendChild(document.createElement('div'))
  container.innerHTML = renderToString(tree)
  const email = container.querySelector<HTMLInputElement>('#login-email')!
  const password = container.querySelector<HTMLInputElement>('#login-password')!
  email.value = 'qa@example.invalid'
  password.value = 'test-only'
  render(tree, { container, hydrate: true })
  expect(email.value).toBe('qa@example.invalid')
  expect(password.value).toBe('test-only')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(signInWithPassword).toHaveBeenCalledWith({
    email: 'qa@example.invalid', password: 'test-only',
  }))
})

it.each([
  [false, '/student/dashboard'],
  [true, '/change-password'],
] as const)('offers the same guarded destination after a stalled transition (%s)', async (mustChange, path) => {
  vi.useFakeTimers()
  try {
    const { view } = submit({ must_change_password: mustChange }, false)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(view.queryByText(auth.login.retryNavigation)).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(view.getByText(auth.login.retryNavigation).getAttribute('href')).toBe(path)
    expect(signInWithPassword).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('rotates the showcase only while its desktop view is visible', () => {
  vi.useFakeTimers()
  const media = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', () => media)
  try {
    const { container, unmount } = render(
      <NextIntlClientProvider locale="en" messages={{ auth }}>
        <LoginIntroProvider><LoginPage /></LoginIntroProvider>
      </NextIntlClientProvider>
    )
    const current = () => container.querySelector('aside [aria-pressed="true"]')
    const first = current()
    expect(first).not.toBeNull()
    act(() => { vi.advanceTimersByTime(6500) })
    expect(current()).toBe(first)
    media.matches = true
    act(() => { media.dispatchEvent(new Event('change')); vi.advanceTimersByTime(6500) })
    const second = current()
    expect(second).not.toBe(first)
    media.matches = false
    act(() => { media.dispatchEvent(new Event('change')); vi.advanceTimersByTime(6500) })
    expect(current()).toBe(second)
    unmount()
  } finally {
    vi.useRealTimers()
  }
})
