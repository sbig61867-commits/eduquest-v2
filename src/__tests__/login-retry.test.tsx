import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import auth from '@/messages/en/auth.json'
import LoginPage from '@/app/(auth)/login/page'

vi.mock('next/navigation', () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/public/auth-top-bar', () => ({ AuthTopBar: () => null }))
vi.mock('@/components/shared/turnstile', () => ({ Turnstile: () => null }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))
afterEach(() => { vi.unstubAllGlobals() })

it('unlocks member login after network failure and accepts a retry', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const request = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ error: 'Retry received' }, { status: 503 }))
  vi.stubGlobal('fetch', request)
  const view = render(<NextIntlClientProvider locale="en" messages={{ auth }}><LoginPage /></NextIntlClientProvider>)
  const form = view.container.querySelector('form')!
  const button = form.querySelector('button[type=submit]')!
  fireEvent.change(form.querySelector('#login-email')!, { target: { value: 'QOU-S48203917' } })
  fireEvent.change(form.querySelector('#login-password')!, { target: { value: 'test' } })
  fireEvent.submit(form)
  fireEvent.submit(form)
  await view.findByText(auth.login.errors.auth_callback_failed)
  expect(request).toHaveBeenCalledTimes(1)
  expect(button).toBeEnabled()
  fireEvent.submit(form)
  await view.findByText('Retry received')
  await waitFor(() => expect(button).toBeEnabled())
  expect(request).toHaveBeenCalledTimes(2)
})
