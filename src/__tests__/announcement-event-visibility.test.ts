import { beforeEach, expect, it, vi } from 'vitest'
import { DELETE, POST } from '@/app/api/announcements/events/route'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), select: vi.fn(), eq: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn(),
  admin: vi.fn(), upsert: vi.fn(),
}))
vi.mock('@/lib/api-error', () => ({ apiErr: async (code: string) => ({ code }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }))
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.admin }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'student' } } }) },
    from: () => ({ select: () => ({ eq: () => ({
      single: async () => ({ data: { role: 'student', tenant_id: 'school' } }),
    }) }) }),
    rpc: mocks.rpc,
  }),
}))

const id = '12345678-1234-4123-8123-123456789abc'
const request = (kind: string) => new Request('https://example.invalid/api/announcements/events', {
  method: 'POST', body: JSON.stringify({ id, kind }),
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rpc.mockReturnValue(mocks)
  mocks.select.mockReturnValue(mocks)
  mocks.eq.mockReturnValue(mocks)
  mocks.limit.mockReturnValue(mocks)
  mocks.admin.mockReturnValue({ from: () => mocks })
  mocks.upsert.mockResolvedValue({ error: null })
})

it('requests only one visible announcement and no content for a view', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: { id, collect_interest: false } })
  expect((await POST(request('view')))?.status).toBe(200)
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('get_student_announcements')
  expect(mocks.select).toHaveBeenCalledExactlyOnceWith('id, collect_interest')
  expect(mocks.eq).toHaveBeenCalledExactlyOnceWith('id', id)
  expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(1)
  expect(mocks.upsert).toHaveBeenCalledTimes(1)
})

it('rechecks visibility for every action and refuses writes on errors or mismatched IDs', async () => {
  for (const result of [{ data: null }, { data: { id: 'other' } }, { data: { id }, error: {} }]) {
    mocks.maybeSingle.mockResolvedValue(result)
    expect((await POST(request('click')))?.status).toBe(404)
    expect((await DELETE(request('interest')))?.status).toBe(404)
  }
  expect(mocks.rpc).toHaveBeenCalledTimes(6)
  expect(mocks.admin).not.toHaveBeenCalled()
})

it('requires interest collection to be enabled', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: { id, collect_interest: false } })
  expect((await POST(request('interest')))?.status).toBe(403)
  expect(mocks.admin).not.toHaveBeenCalled()
})
