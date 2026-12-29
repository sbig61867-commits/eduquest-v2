/**
 * Security & Auth E2E tests — run against production (eduquest-v2.vercel.app).
 *
 * Covers:
 *  1. Unauthenticated access → redirect to /login (all protected prefixes)
 *  2. Role isolation — student cannot reach teacher/admin routes
 *  3. API routes return 401 without a valid session
 *  4. Login page renders correctly and rejects bad credentials
 *  5. Google OAuth button follows the configured sign-in setting
 */
import { test, expect, type Page } from '@playwright/test'

// A real student test account, from the environment — never committed.
const STUDENT_EMAIL = process.env.E2E_STUDENT_EMAIL ?? ''
const STUDENT_PASS  = process.env.E2E_STUDENT_PASSWORD ?? ''

// ── helpers ────────────────────────────────────────────────────────────────

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.waitForSelector('input[type="password"]', { timeout: 30_000 })
  await expect(page.locator('button[type="submit"]')).toBeEnabled()
  await page.locator('input[autocomplete="username"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.locator('button[type="submit"]').click()
}

// ── 1. Unauthenticated redirect ────────────────────────────────────────────

test.describe('Unauthenticated access → /login redirect', () => {
  const protectedRoutes = [
    '/teacher/dashboard',
    '/student/dashboard',
    '/admin/dashboard',
    '/super-admin/dashboard',
    '/center/dashboard',
  ]

  for (const route of protectedRoutes) {
    test(`${route} redirects to /login`, async ({ page }) => {
      await page.goto(route)
      await expect(page).toHaveURL(/\/login/, { timeout: 15_000 })
    })
  }
})

// ── 2. API routes → 401 without session ────────────────────────────────────

test.describe('API routes without session → 401', () => {
  const apiRoutes = [
    '/api/admin/create-user',
    '/api/admin/toggle-user',
    '/api/invitations',
    '/api/requests',
    '/api/announcements',
  ]

  for (const route of apiRoutes) {
    test(`POST ${route} → blocked without a session`, async ({ request }) => {
      // maxRedirects: 0 — inspect the API route's OWN response, not whatever
      // the redirect target (/login, a GET-only page) returns for a followed
      // POST. proxy.ts intercepts these paths before the route handler runs
      // and 307-redirects to /login (stronger than a bare 401: the request
      // never reaches application code at all); a route outside proxy's
      // matcher would instead 401 from its own `if (!user)` check. Both are
      // valid "blocked" outcomes — what must never happen is a 2xx/POST
      // actually executing.
      const res = await request.post(route, { data: {}, maxRedirects: 0 })
      const status = res.status()
      if (status >= 300 && status < 400) {
        expect(res.headers()['location']).toMatch(/\/login/)
      } else {
        expect(status).toBe(401)
      }
    })
  }
})

// ── 3. Login page ──────────────────────────────────────────────────────────

test.describe('Login page', () => {
  test('renders email or member ID + password fields and submit button', async ({ page }) => {
    await page.goto('/login')
    await expect(page.locator('input[type="text"][autocomplete="username"]')).toBeVisible()
    await expect(page.locator('input[type="password"]')).toBeVisible()
    await expect(page.locator('button[type="submit"]')).toBeVisible()
  })

  test('Google sign-in matches the deployment setting', async ({ page }) => {
    await page.goto('/login')
    // Button text contains "Google" (case-insensitive)
    const googleBtn = page.getByRole('button', { name: /google/i })
    await expect(page.locator('button[type="submit"]')).toBeEnabled()
    if (process.env.NEXT_PUBLIC_GOOGLE_SIGNIN === 'on') {
      await expect(googleBtn).toBeVisible({ timeout: 10_000 })
    } else {
      await expect(googleBtn).toHaveCount(0)
    }
  })

  test('bad credentials show an error message', async ({ page }) => {
    await loginAs(page, 'nobody@example.com', 'wrongpassword')
    // Should stay on /login and show some error feedback
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 })
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible({ timeout: 30_000 })
  })
})

// ── 4. Role isolation ──────────────────────────────────────────────────────

test.describe('Role isolation — student cannot reach teacher routes', () => {
  test.skip(!STUDENT_EMAIL || !STUDENT_PASS, 'set E2E_STUDENT_EMAIL / E2E_STUDENT_PASSWORD')
  test.beforeEach(async ({ page }) => {
    await loginAs(page, STUDENT_EMAIL, STUDENT_PASS)
    await page.waitForURL(/\/student\/dashboard/, { timeout: 60_000 })
  })

  test('valid session resumes on home, then sign-out clears it on this browser', async ({ page, context }) => {
    const authCookies = async () => (await context.cookies()).filter(c => /^sb-.+-auth-token(?:\.\d+)?$/.test(c.name)).length
    expect(await authCookies()).toBeGreaterThan(0)
    await page.goto('/')
    await expect(page).toHaveURL(/\/student\/dashboard/)
    await page.getByRole('button', { name: /^(Sign out|تسجيل الخروج)$/i }).click()
    await expect(page).toHaveURL(/\/login/, { timeout: 30_000 })
    expect(await authCookies()).toBe(0)
    await page.goto('/student/dashboard')
    await expect(page).toHaveURL(/\/login/)
  })

  test('student visiting /teacher/dashboard is redirected away', async ({ page }) => {
    await page.goto('/teacher/dashboard')
    // Must not stay on a teacher route — redirected to student dashboard or login
    await expect(page).not.toHaveURL(/\/teacher\//, { timeout: 15_000 })
  })

  test('student visiting /admin/dashboard is redirected away', async ({ page }) => {
    await page.goto('/admin/dashboard')
    await expect(page).not.toHaveURL(/\/admin\//, { timeout: 15_000 })
  })
})

// ── 5. Security headers ────────────────────────────────────────────────────

test.describe('Security headers on main page', () => {
  test('X-Frame-Options or CSP frame-ancestors is set', async ({ request }) => {
    const res = await request.get('/')
    const xfo = res.headers()['x-frame-options']
    const csp = res.headers()['content-security-policy']
    const hasFrameProtection =
      (xfo && /DENY|SAMEORIGIN/i.test(xfo)) ||
      (csp && csp.includes('frame-ancestors'))
    expect(hasFrameProtection).toBeTruthy()
  })

  test('X-Content-Type-Options is nosniff', async ({ request }) => {
    const res = await request.get('/')
    expect(res.headers()['x-content-type-options']).toBe('nosniff')
  })
})
