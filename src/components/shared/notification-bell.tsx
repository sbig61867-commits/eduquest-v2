'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell, BookOpen, ClipboardList, BarChart2, Send, UserPlus, Mail, Building2, Sparkles } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import { useTranslations, useLocale } from 'next-intl'
import type { Locale } from '@/i18n/config'

interface Notif { id: string; type: string; title: string; subtitle: string; date: string; href: string }

const ICONS: Record<string, typeof Bell> = {
  lesson: BookOpen, exam: ClipboardList, grade: BarChart2,
  submission: Send, user: UserPlus, message: Mail, tenant: Building2, ai_alert: Sparkles,
}
const COLORS: Record<string, string> = {
  lesson: 'bg-violet-600/20 text-violet-400', exam: 'bg-amber-600/20 text-amber-400',
  grade: 'bg-emerald-600/20 text-emerald-400', submission: 'bg-blue-600/20 text-blue-400',
  user: 'bg-cyan-600/20 text-cyan-400', message: 'bg-pink-600/20 text-pink-400',
  tenant: 'bg-indigo-600/20 text-indigo-400', ai_alert: 'bg-amber-600/20 text-amber-400',
}
const SEEN_KEY = 'eq_notif_seen_at'

export function NotificationBell() {
  const t = useTranslations('common.notifications')
  const locale = useLocale() as Locale
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Notif[]>([])
  const [loading, setLoading] = useState(false)
  // Lazy init reads localStorage client-side (SSR returns 0 — avoids setState-in-effect)
  const [seenAt, setSeenAt] = useState<number>(() =>
    typeof window !== 'undefined' ? Number(localStorage.getItem(SEEN_KEY) ?? 0) : 0
  )
  const ref = useRef<HTMLDivElement>(null)

  const inFlight = useRef(false)
  const lastSuccess = useRef<number | null>(null)
  const opened = useRef(false)

  async function load() {
    const started = Date.now()
    if (inFlight.current || (lastSuccess.current !== null && started - lastSuccess.current < 15_000)) return
    inFlight.current = true
    setLoading(true)
    try {
      const res = await fetch('/api/notifications', { signal: AbortSignal.timeout(20_000) })
      if (res.ok) {
        setItems((await res.json()).notifications ?? [])
        lastSuccess.current = started
      }
    } catch { /* ignore */ }
    inFlight.current = false
    setLoading(false)
  }

  // Initial fetch (for the unread badge). seenAt is initialised via useState lazy
  // init above — no need to set it here.
  useEffect(() => {
    // First badge load waits until the page itself has loaded, so it never
    // competes with the page's own requests (on the student dashboard it runs
    // many of the same queries).
    // Spread both the initial and recurring reads over the same window.
    let interval: ReturnType<typeof setInterval> | undefined
    const refresh = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const first = setTimeout(() => {
      if (!opened.current) refresh()
      interval = setInterval(refresh, 5 * 60_000)
    }, 2500 + Math.floor(Math.random() * 10_000))
    const resume = () => {
      if (interval !== undefined && (lastSuccess.current === null || Date.now() - lastSuccess.current >= 300_000)) refresh()
    }
    document.addEventListener('visibilitychange', resume)
    return () => {
      clearTimeout(first)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])

  // Close on outside click.
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])

  const unread = items.filter(n => new Date(n.date).getTime() > seenAt).length

  function toggle() {
    const next = !open
    setOpen(next)
    if (next) {
      opened.current = true
      load()
      const now = inFlight.current ? Date.now() : lastSuccess.current ?? Date.now()
      localStorage.setItem(SEEN_KEY, String(now))
      setSeenAt(now)
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button onClick={toggle} aria-label={t('label')}
        className="eq-focus relative p-2 rounded-control text-fg-3 hover:text-fg hover:bg-elevated transition-colors">
        <Bell className="w-5 h-5" />
        {unread > 0 && (
          <span className="absolute top-1 end-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        // Anchored with LOGICAL insets so the panel opens INTO the page, not
        // off its edge: `end-0` pins the edge nearest the bell and the panel
        // grows towards the middle of the screen — under RTL the bell sits on
        // the left, so the panel now extends rightwards instead of spilling
        // past the left edge (the old `right-0` was a physical anchor: correct
        // in LTR, off-screen in RTL).
        //
        // `dir="rtl"` MUST stay off this element. Chrome resolves
        // `inset-inline-*` on an absolutely positioned box against that box's
        // OWN direction, so a hardcoded rtl here would make `end-0` extend
        // rightwards in English too and clip on the right. The direction the
        // insets must follow is the page's, which this element inherits; the
        // Arabic text keeps its own direction on the inner wrapper below.
        <div className="fixed sm:absolute top-16 sm:top-auto sm:mt-2 end-3 sm:end-0 sm:start-auto w-[calc(100vw-1.5rem)] sm:w-80 bg-surface border border-line-strong rounded-overlay shadow-overlay overflow-hidden z-50">
          <div>
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="text-white font-semibold text-sm">{t('label')}</span>
            {loading && <span className="text-slate-500 text-xs">{t('refreshing')}</span>}
          </div>
          <div className="max-h-[70vh] overflow-y-auto">
            {items.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <Bell className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                <p className="text-slate-400 text-sm">{t('empty')}</p>
              </div>
            ) : items.map(n => {
              const Icon = ICONS[n.type] ?? Bell
              const isNew = new Date(n.date).getTime() > seenAt
              return (
                <button key={n.id}
                  onClick={() => { setOpen(false); router.push(n.href) }}
                  className={`w-full text-start flex items-start gap-3 px-4 py-3 border-b border-slate-800/60 hover:bg-slate-800/50 transition-colors ${isNew ? 'bg-slate-800/30' : ''}`}>
                  <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${COLORS[n.type] ?? 'bg-slate-700 text-slate-300'}`}>
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-white text-sm truncate">{n.title}</span>
                    {n.subtitle && <span className="block text-slate-400 text-xs truncate">{n.subtitle}</span>}
                    <span className="block text-slate-500 text-[11px] mt-0.5">{formatDate(n.date, locale)}</span>
                  </span>
                  {isNew && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0 mt-1.5" />}
                </button>
              )
            })}
          </div>
          </div>
        </div>
      )}
    </div>
  )
}
