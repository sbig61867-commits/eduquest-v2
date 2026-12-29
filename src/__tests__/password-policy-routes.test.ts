import { expect, it, vi } from 'vitest'
import { POST as accept } from '@/app/api/auth/accept-invitation/route'
import { POST as change } from '@/app/api/auth/change-password/route'

const provider = vi.hoisted(() => vi.fn())
vi.mock('@supabase/supabase-js', () => ({ createClient: provider }))
vi.mock('@/lib/api-error', () => ({ apiErr: async (code: string) => ({ code, error: code }) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'qa' } } }) } }),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }))
vi.mock('@/lib/captcha', () => ({ captchaTokenFrom: () => null, ipLimitFor: async () => ({ key: 'qa' }) }))

it.each([['accept-invitation', accept], ['change-password', change]] as const)(
  'rejects common passwords in %s without sending them to the provider', async (path, post) => {
    const response = await post(new Request('https://example.invalid/api/auth/' + path, {
      method: 'POST',
      body: JSON.stringify({ token: 'qa', email: 'qa@example.invalid', password: 'Password123!' }),
    }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'passwordTooCommon' })
    expect(provider).not.toHaveBeenCalled()
  },
)
