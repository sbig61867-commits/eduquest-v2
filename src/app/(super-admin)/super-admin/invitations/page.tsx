import { firstOwnerInvitations } from '@/lib/data/owner-invitations'
export const dynamic = 'force-dynamic'

import { createClient, getAuthUser } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { InvitationsClient } from '@/components/shared/invitations-client'

export default async function SuperAdminInvitationsPage() {
  const supabase = await createClient()
  const user = await getAuthUser(supabase)
  if (!user) redirect('/login')

  const initialPage = firstOwnerInvitations(supabase, user.id).catch(() => null)
  const { data: tenants } = await supabase
    .from('tenants').select('id, name').eq('is_active', true).order('name')

  return (
    <InvitationsClient
      initialPage={initialPage}
      callerRole="super_admin"
      tenants={tenants ?? []}
      groups={[]}
    />
  )
}
