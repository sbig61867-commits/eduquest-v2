import { apiErr } from '@/lib/api-error'
import { isCommonPassword } from '@/lib/common-password'
import { NextResponse } from 'next/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { rateLimit } from '@/lib/rate-limit'
import { captchaTokenFrom, ipLimitFor, type TieredLimit } from '@/lib/captcha'
import { checkSeatLimit, isSeatRole, seatRoleFromDbError, SEAT_LIMIT_CODE } from '@/lib/seat-limit'
import { checkNameParts, type NameParts } from '@/lib/person-name'
import { saveStudentName } from '@/lib/student-names'

// Per IP: a ceiling on bulk account creation. A whole class joins from one
// school IP, so a verified Turnstile token earns the classroom-sized bucket;
// without one the pre-Turnstile limit applies (src/lib/captcha.ts). The
// invitation's own max_uses, expiry and the plan's seat limit still apply.
const IP_LIMITS: TieredLimit = {
  human: { limit: 60, windowSecs: 3600 },
  strict: { limit: 5, windowSecs: 3600 },
}

function getAdminClient() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

export async function POST(request: Request) {
 try {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  let body: { token?: string; email?: string; password?: string; fullName?: string; nameParts?: unknown }
  try { body = await request.json() }
  catch { return NextResponse.json({ ...(await apiErr('invalidData')) }, { status: 400 }) }

  const { key, ...ipLimit } = await ipLimitFor('accept-invitation', ip, captchaTokenFrom(body), IP_LIMITS)
  const rl = await rateLimit(key, ipLimit)
  if (!rl.allowed) {
    return NextResponse.json(
      { ...(await apiErr('tooManyRequests')) },
      { status: 429, headers: { 'Retry-After': String(Math.ceil((rl.resetAt - Date.now()) / 1000)) } }
    )
  }

  const { token, email, password } = body

  if (!token || !email || !password) {
    return NextResponse.json({ ...(await apiErr('missingFields')) }, { status: 400 })
  }
  if (typeof password !== 'string' || password.length < 8) {
    return NextResponse.json({ ...(await apiErr('passwordTooShort')) }, { status: 400 })
  }
  if (isCommonPassword(password)) return NextResponse.json({ ...(await apiErr('passwordTooCommon')) }, { status: 400 })

  const cleanEmail = email.trim().toLowerCase()
  const admin = getAdminClient()

  // ── Step 1: validate & lock invitation ───────────────────────
  const { data: inv, error: invErr } = await admin
    .from('invitations')
    .select('id, role, tenant_id, email, group_id, course_id, is_public, max_uses, use_count, status, expires_at, is_university_student')
    .eq('token', token)
    .eq('status', 'pending')
    .gt('expires_at', new Date().toISOString())
    .single()

  if (invErr || !inv) {
    return NextResponse.json(
      { ...(await apiErr('invitationInvalid')) },
      { status: 410 }
    )
  }

  // Check max_uses for public links
  if (inv.is_public && inv.max_uses != null && inv.use_count >= inv.max_uses) {
    return NextResponse.json(
      { ...(await apiErr('invitationMaxUses')) },
      { status: 410 }
    )
  }

  // ── Step 1a: the name. A student registers with their real four-part name
  // (src/lib/person-name.ts); other roles keep the single full-name field.
  // A student's `full_name` is only first + family name; the four parts are
  // stored privately in step 3b (src/lib/student-names.ts).
  let fullName: string
  let studentParts: NameParts | null = null
  if (inv.role === 'student') {
    const name = checkNameParts(body.nameParts)
    if (!name.ok) {
      return NextResponse.json({ ...(await apiErr('studentNameInvalid')), fields: name.errors }, { status: 400 })
    }
    fullName = name.shortName
    studentParts = name.parts
  } else {
    fullName = typeof body.fullName === 'string' ? body.fullName.trim() : ''
    if (!fullName) return NextResponse.json({ ...(await apiErr('missingFields')) }, { status: 400 })
    if (fullName.length < 2) return NextResponse.json({ ...(await apiErr('fullNameTooShort')) }, { status: 400 })
  }

  // ── Step 1b: the institution must not be suspended ────────────
  // A pending link would otherwise mint an ACTIVE account inside a suspended
  // tenant (accept_invitation re-checks this in the DB as well).
  const { data: tenant } = await admin
    .from('tenants').select('is_active').eq('id', inv.tenant_id).maybeSingle()
  if (!tenant?.is_active) {
    return NextResponse.json({ ...(await apiErr('invitationInvalid')) }, { status: 410 })
  }

  // ── Step 2: verify email for private invitations ──────────────
  if (!inv.is_public) {
    if (!inv.email || inv.email.toLowerCase() !== cleanEmail) {
      return NextResponse.json(
        { ...(await apiErr('invitationEmailMismatch')) },
        { status: 403 }
      )
    }
  }

  // ── Step 2b: plan seat cap (students / teachers) ─────────────
  // Checked before the auth user is created so a refusal needs no rollback.
  // Public multi-use links are the main way a tenant could silently exceed
  // its plan. accept_invitation re-checks it race-free (DB trigger).
  if (isSeatRole(inv.role)) {
    const seat = await checkSeatLimit(admin, inv.tenant_id, inv.role)
    if (!seat.allowed) {
      return NextResponse.json({ ...(await apiErr(SEAT_LIMIT_CODE[inv.role])) }, { status: 403 })
    }
  }

  // ── Step 3: create auth user ──────────────────────────────────
  const { data: authData, error: authError } = await admin.auth.admin.createUser({
    email: cleanEmail,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  })

  if (authError) {
    const m = (authError.message ?? '').toLowerCase()
    // Supabase signals a duplicate via several shapes depending on version:
    // message contains "already"/"registered"/"exists", code 'email_exists', or HTTP 422.
    const isDuplicate =
      m.includes('already') || m.includes('registered') || m.includes('exists') ||
      authError.code === 'email_exists' || authError.status === 422
    if (isDuplicate) {
      return NextResponse.json(
        { ...(await apiErr('accountExists')) },
        { status: 409 }
      )
    }
    console.error('[accept-invitation] createUser error:', authError)
    return NextResponse.json({ ...(await apiErr('signupFailed')) }, { status: 400 })
  }

  const userId = authData.user.id

  try {
    // ── Step 3b: carry the invitation's student population onto the profile.
    // Written before accept_invitation so a failure here still lands in the
    // rollback below (the placeholder profile row already exists, created by
    // the handle_new_user trigger). accept_invitation itself is left untouched
    // — supabase/fix_rls_write_path_migration.sql is still pending on it.
    if (inv.role === 'student') {
      const { error: affErr } = await admin
        .from('users')
        .update({ is_university_student: inv.is_university_student !== false })
        .eq('id', userId)
      if (affErr) throw new Error(`student affiliation: ${affErr.message}`)
    }
    // The four parts, private to the student; `fullName` becomes what the
    // profile row now holds, so accept_invitation writes the same value.
    if (studentParts) fullName = await saveStudentName(admin, userId, studentParts)

    // ── Steps 4-7, atomically: the earlier SELECT (above) was only a
    // fail-fast/email-match check and is NOT race-safe on its own — two
    // concurrent accepts of a multi-use link could both pass it before
    // either write happened. `accept_invitation` re-validates status/expiry/
    // max_uses under `SELECT ... FOR UPDATE` in one transaction, then sets
    // role/tenant/full_name on the (trigger-created) profile row, marks the
    // invitation used, and enrolls the student in the group/course — so a
    // link capped at N uses can never admit more than N under concurrency.
    const { error: rpcErr } = await admin.rpc('accept_invitation', {
      p_token: token,
      p_user_id: userId,
      p_full_name: fullName,
    })

    if (rpcErr) {
      const code = rpcErr.message ?? ''
      if (code.includes('INVITATION_INVALID_OR_EXPIRED')) {
        // Someone else consumed the last use (or it expired) between our
        // fail-fast check and this atomic accept — not a server error.
        await admin.auth.admin.deleteUser(userId).catch(e =>
          console.error('[accept-invitation] ROLLBACK FAILED, orphaned user:', userId, e)
        )
        return NextResponse.json(
          { ...(await apiErr('invitationUnusable')) },
          { status: 410 }
        )
      }
      // The last seat was taken between the pre-check and the accept.
      const full = seatRoleFromDbError(code)
      if (full) {
        await admin.auth.admin.deleteUser(userId).catch(e =>
          console.error('[accept-invitation] ROLLBACK FAILED, orphaned user:', userId, e)
        )
        return NextResponse.json({ ...(await apiErr(SEAT_LIMIT_CODE[full])) }, { status: 403 })
      }
      if (code.includes('GROUP_FULL')) {
        // The invitation's group hit its seat cap (accept_invitation_group_rules_migration.sql).
        // The RPC rolled back, so the invitation use was not consumed.
        await admin.auth.admin.deleteUser(userId).catch(e =>
          console.error('[accept-invitation] ROLLBACK FAILED, orphaned user:', userId, e)
        )
        return NextResponse.json({ ...(await apiErr('invitationGroupFull')) }, { status: 409 })
      }
      throw new Error(`accept_invitation: ${rpcErr.message}`)
    }

    return NextResponse.json({ email: cleanEmail })

  } catch (err) {
    // Rollback: delete the auth user so the email can be used again
    await admin.auth.admin.deleteUser(userId).catch(e =>
      console.error('[accept-invitation] ROLLBACK FAILED, orphaned user:', userId, e)
    )
    const detail = err instanceof Error ? err.message : String(err)
    console.error('[accept-invitation] error after auth user created:', detail)
    return NextResponse.json(
      { ...(await apiErr('signupFailed')) },
      { status: 500 }
    )
  }
 } catch (outer) {
    // Any unhandled error in steps 1-3 (before the auth user is created) lands here.
    // Without this, the route would return a 500 HTML page and the client would
    // show its generic "Registration failed" fallback, hiding the real cause.
    const detail = outer instanceof Error ? outer.message : String(outer)
    console.error('[accept-invitation] unhandled error:', detail)
    return NextResponse.json(
      { ...(await apiErr('signupServerError')) },
      { status: 500 }
    )
 }
}
