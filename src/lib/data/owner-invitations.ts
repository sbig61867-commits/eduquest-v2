import type { SupabaseClient } from '@supabase/supabase-js'
import type { Invitation } from '@/types'

export type OwnerInvitation = Pick<Invitation, 'id' | 'token' | 'email' | 'role' | 'status' | 'expires_at' | 'tenants'> & {
  is_public?: boolean
  max_uses?: number | null
  use_count?: number
}
export type OwnerPage = { invitations: OwnerInvitation[]; hasMore: boolean; seats: null }

// Only called with the signed-in client's RLS and a live owner-role check.
export async function ownerInvitationPage(db: SupabaseClient, page: number): Promise<OwnerPage | null> {
  const size = 30
  const start = (page - 1) * size
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(start + size)) return null
  const { data, error } = await db.from('invitations')
    .select('id,token,email,role,status,expires_at,is_public,max_uses,use_count,tenants(name)')
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(start, start + size)
  if (error || !data) return null
  return { invitations: data.slice(0, size) as unknown as OwnerInvitation[], hasMore: data.length > size, seats: null }
}

export async function firstOwnerInvitations(db: SupabaseClient, id: string) {
  // Keep the API's live identity and profile checks, overlapping both reads.
  const [auth, profile] = await Promise.all([
    db.auth.getUser(),
    db.from('users').select('role').eq('id', id).single(),
  ])
  if (auth.error || auth.data.user?.id !== id || profile.error || profile.data?.role !== 'super_admin') return null
  return ownerInvitationPage(db, 1)
}
