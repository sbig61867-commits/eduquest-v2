export const dynamic = 'force-dynamic'

import { createClient } from '@/lib/supabase/server'
import { getSeatUsage, seatStatus, type SeatRole, type SeatStatus } from '@/lib/seat-limit'
import type { Tenant } from '@/types'
import { TenantsClient } from './tenants-client'

export default async function TenantsPage() {
  const supabase = await createClient()
  const tenants: Tenant[] = []
  const seats: Record<string, Record<SeatRole, SeatStatus>> = {}
  const batch = 500
  for (let offset = 0; ; offset += batch) {
    // Left embeds keep archived and empty institutions. Only counts cross the wire.
    const result = await supabase.from('tenants')
      .select(`id,name,slug,code,logo_url,is_active,created_at,institution_type,structure_mode,has_center,student_limit,teacher_limit,storage_limit_mb,
        learners:users!users_tenant_id_fkey(count),educators:users!users_tenant_id_fkey(count)`)
      .eq('learners.role', 'student').eq('learners.is_active', true)
      .eq('educators.role', 'teacher').eq('educators.is_active', true)
      .order('created_at', { ascending: false }).order('id')
      .range(offset, offset + batch - 1)

    if (result.error) {
      // Older installations can lack optional plan columns or the named relationship.
      const legacy = await supabase.from('tenants').select('*')
        .order('created_at', { ascending: false }).order('id')
        .range(offset, offset + batch - 1)
      if (legacy.error) throw legacy.error
      tenants.push(...legacy.data)
      for (let i = 0; i < legacy.data.length; i += 4) {
        await Promise.all(legacy.data.slice(i, i + 4).map(async row => {
          seats[row.id] = await getSeatUsage(supabase, row.id, row)
        }))
      }
      if (legacy.data.length < batch) break
      continue
    }

    for (const { learners, educators, ...row } of result.data) {
      tenants.push(row)
      seats[row.id] = {
        student: seatStatus(row.student_limit, learners[0]?.count ?? 0),
        teacher: seatStatus(row.teacher_limit, educators[0]?.count ?? 0),
      }
    }
    if (result.data.length < batch) break
  }
  return <TenantsClient initialTenants={tenants} seats={seats} />
}
