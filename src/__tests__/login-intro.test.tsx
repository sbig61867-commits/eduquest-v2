import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'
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
