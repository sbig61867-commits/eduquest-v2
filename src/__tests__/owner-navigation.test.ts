import { describe, expect, it, vi } from 'vitest'
import { firstOwnerInvitations, ownerInvitationPage } from '@/lib/data/owner-invitations'
import TenantsPage from '@/app/(super-admin)/super-admin/tenants/page'

const { from } = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from }) }))
vi.mock('@/app/(super-admin)/super-admin/tenants/tenants-client', () => ({ TenantsClient: () => null }))

function query(data: unknown) {
  return {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data, error: null }),
    single: vi.fn().mockResolvedValue({ data, error: null }),
  }
}

describe('owner navigation', () => {
  it('reads active seat counts without per-institution requests and retains archived rows', async () => {
    const rows = Array.from({ length: 10 }, (_, id) => ({
      id: String(id), is_active: id !== 0, student_limit: 2, teacher_limit: null,
      learners: [{ count: id }], educators: [{ count: 0 }],
    }))
    const tenants = query(rows)
    from.mockReset().mockReturnValue(tenants)
    const { props } = await TenantsPage()
    expect(from).toHaveBeenCalledExactlyOnceWith('tenants')
    expect(tenants.eq.mock.calls).toEqual([
      ['learners.role', 'student'], ['learners.is_active', true],
      ['educators.role', 'teacher'], ['educators.is_active', true],
    ])
    expect(props.initialTenants).toHaveLength(10)
    expect(props.initialTenants[0].is_active).toBe(false)
    expect(props.seats['2'].student.allowed).toBe(false)
    expect(props.seats['0'].teacher.used).toBe(0)
  })

  it('keeps the last institution past a full batch', async () => {
    const row = { id: 'end', learners: [], educators: [] }
    const tenants = query([row])
    tenants.range.mockResolvedValueOnce({ data: Array.from({ length: 500 }, (_, id) => ({ ...row, id })) })
    from.mockReset().mockReturnValue(tenants)
    const { props } = await TenantsPage()
    expect(props.initialTenants[500].id).toBe('end')
    expect(tenants.range.mock.calls).toEqual([[0, 499], [500, 999]])
  })

  it('checks the live owner role and identity before reading invitation tokens', async () => {
    const db = {
      auth: { getUser: async () => ({ data: { user: { id: 'a' } } }) },
      from: vi.fn().mockReturnValueOnce(query({ role: 'teacher' })).mockReturnValueOnce(query({ role: 'super_admin' })),
    }
    expect(await firstOwnerInvitations(db as never, 'a')).toBeNull()
    expect(await firstOwnerInvitations(db as never, 'b')).toBeNull()
    expect(db.from.mock.calls).toEqual([['users'], ['users']])
  })

  it('returns only 30 invitations and keeps access to later pages', async () => {
    const rows = Array.from({ length: 31 }, (_, id) => ({ id }))
    const q = query(rows)
    const db = { from: () => q } as never
    expect(await ownerInvitationPage(db, 0)).toBeNull()
    const page = await ownerInvitationPage(db, 2)
    expect(q.range).toHaveBeenCalledExactlyOnceWith(30, 60)
    expect(page?.hasMore).toBe(true)
    expect(page?.invitations).toEqual(rows.slice(0, 30))
  })
})
