import { ownerInvitationPage } from '@/lib/data/owner-invitations'
import { apiErr } from '@/lib/api-error'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { sendInvitationEmail } from '@/lib/email'
import { getLocale } from 'next-intl/server'
import { isLocale, toLocale } from '@/i18n/config'
import { rateLimit } from '@/lib/rate-limit'
import { getInvitationDefaults } from '@/lib/settings'
import { canManageAccountOf } from '@/lib/staff-auth'
import { resolveStudentAffiliation } from '@/lib/student-affiliation'
import { getTenantSettings } from '@/lib/structure-mode'
import { checkSeatLimit, getSeatUsage, isSeatRole, SEAT_LIMIT_CODE } from '@/lib/seat-limit'

function getAdminClient() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

// Role ceiling: what roles each caller can invite
const ROLE_CEILING: Record<string, string[]> = {
  super_admin:      ['university_admin', 'center_manager', 'teacher', 'student'],
  university_admin: ['center_manager', 'teacher', 'student'],
  center_manager:   ['teacher', 'student'],
  teacher:          ['student'],
}

// Staff seats are never handed out as a shareable public link.
const PRIVATE_ONLY_INVITE_ROLES = new Set(['university_admin', 'center_manager'])

// Default expiry durations come from platform_settings ('invitation_defaults'),
// editable by the super admin in /super-admin/settings, with hard-coded
// fallbacks in src/lib/settings.ts.

// ── GET /api/invitations ─────────────────────────────────────
// Returns all invitations visible to the current user.
export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ...(await apiErr('unauthorized')) }, { status: 401 })

  const { data: profile } = await supabase
    .from('users').select('role, tenant_id').eq('id', user.id).single()
  if (!profile) return NextResponse.json({ ...(await apiErr('profileNotFound')) }, { status: 403 })

  const page = new URL(request.url).searchParams.get('ownerPage')
  if (page !== null) {
    if (profile.role !== 'super_admin') return NextResponse.json({}, { status: 403 })
    const result = await ownerInvitationPage(supabase, Number(page))
    return result ? NextResponse.json(result) : NextResponse.json({}, { status: 400 })
  }

  let query = supabase
    .from('invitations')
    .select(`
      *,
      tenants(name),
      groups(name),
      inviter:invited_by(full_name, email)
    `)
    .order('created_at', { ascending: false })

  // Scope: super_admin sees all, others only see their tenant's invitations
  if (profile.role !== 'super_admin') {
    query = query.eq('tenant_id', profile.tenant_id)
  }

  // Teachers only see invitations they created
  if (profile.role === 'teacher') {
    query = query.eq('invited_by', user.id)
  }

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // The institution's plan seats, so the screen can say up front that new
  // links for a full role are paused (the POST refuses them regardless).
  const seats = profile.tenant_id ? await getSeatUsage(getAdminClient(), profile.tenant_id) : null

  return NextResponse.json({ invitations: data ?? [], seats })
}

// ── POST /api/invitations ────────────────────────────────────
// Creates a new invitation. Sends back the invitation URL.
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ...(await apiErr('unauthorized')) }, { status: 401 })

  const { data: caller } = await supabase
    .from('users').select('role, tenant_id, permissions').eq('id', user.id).single()
  if (!caller) return NextResponse.json({ ...(await apiErr('profileNotFound')) }, { status: 403 })

  if (!ROLE_CEILING[caller.role]) {
    return NextResponse.json({ ...(await apiErr('cannotInvite')) }, { status: 403 })
  }

  // 50 invitations per user per hour
  const rl = await rateLimit(`invitations:${user.id}`, { limit: 50, windowSecs: 3600 })
  if (!rl.allowed) {
    return NextResponse.json(
      { ...(await apiErr('rateLimited')) },
      { status: 429, headers: { 'Retry-After': String(Math.ceil((rl.resetAt - Date.now()) / 1000)) } }
    )
  }

  let body: {
    email?: string
    role?: string
    tenant_id?: string
    group_id?: string
    expires_hours?: number
    is_public?: boolean
    max_uses?: number
    is_university_student?: boolean
  }
  try { body = await request.json() }
  catch { return NextResponse.json({ ...(await apiErr('invalidData')) }, { status: 400 }) }

  const { email, role, group_id, expires_hours } = body
  const isPublic = body.is_public === true
  const maxUses  = body.max_uses ? Number(body.max_uses) : null
  let groupNameSnapshot: string | null = null

  // ── Validate role ────────────────────────────────────────
  if (!role) {
    return NextResponse.json({ ...(await apiErr('roleRequired')) }, { status: 400 })
  }
  if (!ROLE_CEILING[caller.role].includes(role)) {
    return NextResponse.json(
      { error: `Your role (${caller.role}) cannot invite a ${role}` },
      { status: 403 }
    )
  }
  // Staff (admins included) need the capability for the invited role; a
  // teacher's ceiling is already students of their own groups only.
  if (caller.role !== 'teacher' && !canManageAccountOf(caller, role)) {
    return NextResponse.json({ ...(await apiErr('cannotInviteRole')) }, { status: 403 })
  }

  // ── Public link rules ────────────────────────────────────
  // High-privilege staff roles must ALWAYS be email-specific, whoever invites:
  // a shareable public link to an admin/centre-manager seat would let anyone
  // holding the URL claim staff access to the tenant.
  if (isPublic && PRIVATE_ONLY_INVITE_ROLES.has(role)) {
    return NextResponse.json(
      { ...(await apiErr('staffInviteMustBePrivate')) },
      { status: 400 }
    )
  }

  // ── Email validation ─────────────────────────────────────
  if (!isPublic) {
    if (!email?.trim()) {
      return NextResponse.json({ ...(await apiErr('emailRequiredPrivate')) }, { status: 400 })
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ ...(await apiErr('invalidEmail')) }, { status: 400 })
    }
  }

  // ── Resolve tenant_id ────────────────────────────────────
  const tenant_id = caller.role === 'super_admin'
    ? (body.tenant_id ?? null)
    : caller.tenant_id

  if (!tenant_id) {
    return NextResponse.json({ ...(await apiErr('tenantIdRequiredForRole')) }, { status: 400 })
  }

  // Verify tenant exists and is active
  if (caller.role === 'super_admin') {
    const { data: tenant } = await supabase.from('tenants').select('id, is_active').eq('id', tenant_id).single()
    if (!tenant) return NextResponse.json({ ...(await apiErr('tenantNotFound')) }, { status: 404 })
    if (!tenant.is_active) return NextResponse.json({ ...(await apiErr('tenantSuspended')) }, { status: 403 })
  }

  // ── Centre features ──────────────────────────────────────
  // No continuing-education centre ⇒ no centre managers, and every student
  // belongs to the institution (the DB trigger refuses the former as well).
  const { has_center: hasCenter } = await getTenantSettings(supabase, tenant_id)
  if (role === 'center_manager' && !hasCenter) {
    return NextResponse.json({ ...(await apiErr('noCentre')) }, { status: 409 })
  }

  // ── Plan seat cap ────────────────────────────────────────
  // An institution at its student/teacher limit cannot hand out new links
  // for that role until the owner raises the limit or a seat is freed.
  // Links created earlier stay, but every join is refused while full
  // (accept-invitation + the DB trigger), so none of them can overshoot.
  if (isSeatRole(role)) {
    const seat = await checkSeatLimit(getAdminClient(), tenant_id, role)
    if (!seat.allowed) {
      return NextResponse.json({ ...(await apiErr(SEAT_LIMIT_CODE[role])), limit: seat.limit }, { status: 403 })
    }
  }

  // ── Validate group_id if provided ───────────────────────
  if (group_id) {
    if (role !== 'student') {
      return NextResponse.json({ ...(await apiErr('groupOnlyForStudents')) }, { status: 400 })
    }
    const { data: group } = await supabase
      .from('groups').select('id, name, teacher_id, tenant_id').eq('id', group_id).single()

    if (!group || group.tenant_id !== tenant_id) {
      return NextResponse.json({ ...(await apiErr('groupNotInTenant')) }, { status: 400 })
    }
    // Teachers can only invite to their own groups
    if (caller.role === 'teacher' && group.teacher_id !== user.id) {
      return NextResponse.json({ ...(await apiErr('inviteOwnGroupsOnly')) }, { status: 403 })
    }
    groupNameSnapshot = group.name
  }

  const adminClient = getAdminClient()

  // ── Email duplicate checks (private invitations only) ────
  if (!isPublic && email) {
    const trimmedEmail = email.trim().toLowerCase()

    const { data: existingUser } = await supabase
      .from('users').select('id, tenant_id').eq('email', trimmedEmail).single()

    if (existingUser) {
      if (existingUser.tenant_id === tenant_id) {
        return NextResponse.json({ ...(await apiErr('emailExists')) }, { status: 409 })
      }
      return NextResponse.json(
        { ...(await apiErr('emailInOtherTenant')) },
        { status: 409 }
      )
    }

    const { data: authExists, error: authCheckError } = await adminClient
      .rpc('check_email_in_auth', { p_email: trimmedEmail })

    if (!authCheckError && authExists) {
      return NextResponse.json(
        { ...(await apiErr('emailRegistered')) },
        { status: 409 }
      )
    }
  }

  // ── Compute expiry ───────────────────────────────────────
  const defaults = await getInvitationDefaults(supabase)
  const roleDefault = defaults[role as 'university_admin' | 'teacher' | 'student'] ?? 48
  const hours = Math.min(Math.max(expires_hours ?? roleDefault, 1), defaults.max_expiry_hours)
  const expires_at = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString()

  // ── Insert ───────────────────────────────────────────────
  const { data: invitation, error: insertError } = await adminClient
    .from('invitations')
    .insert({
      email:               isPublic ? null : email!.trim().toLowerCase(),
      role,
      tenant_id,
      group_id:            group_id ?? null,
      group_name_snapshot: groupNameSnapshot,
      invited_by:          user.id,
      expires_at,
      is_public:           isPublic,
      max_uses:            isPublic ? maxUses : null,
      // Carried onto the account when the invitation is accepted. Gated the
      // same way as direct account creation — see src/lib/student-affiliation.ts.
      is_university_student: role === 'student'
        ? !hasCenter || resolveStudentAffiliation(caller, body.is_university_student)
        : true,
    })
    .select('*')
    .single()

  if (insertError) {
    // Unique constraint violation = pending invitation already exists for this email+tenant
    if (insertError.code === '23505') {
      return NextResponse.json(
        { ...(await apiErr('pendingInvitationExists')) },
        { status: 409 }
      )
    }
    return NextResponse.json({ error: insertError.message }, { status: 500 })
  }

  const baseUrl = (() => {
    const url = process.env.NEXT_PUBLIC_APP_URL
    if (url) return url.replace(/\/$/, '')
    if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
    return 'http://localhost:3000'
  })()
  const joinUrl = `${baseUrl}/join/${invitation.token}`

  // Send invitation email (private links only — public links are shared manually)
  if (!isPublic && invitation.email) {
    const { data: inviterProfile } = await supabase
      .from('users').select('full_name').eq('id', user.id).single()

    // `*` so this keeps working before locale_preferences_migration.sql adds
    // tenants.default_locale (a named missing column would 400 the query).
    const { data: tenant } = await supabase
      .from('tenants').select('*').eq('id', tenant_id).single()

    // The invitee has no account, so no users.locale yet: write in the
    // institution's language, else the inviter's current one.
    const emailLocale = isLocale(tenant?.default_locale) ? tenant.default_locale : toLocale(await getLocale())

    sendInvitationEmail({
      to:              invitation.email,
      role,
      tenantName:      tenant?.name ?? null,
      institutionType: tenant?.institution_type ?? null,
      joinUrl,
      expiresAt:       invitation.expires_at,
      inviterName:     inviterProfile?.full_name ?? undefined,
      locale:          emailLocale,
    }).catch(err => console.error('[email] Failed to send invitation email:', err))
  }

  return NextResponse.json({ invitation, joinUrl }, { status: 201 })
}
