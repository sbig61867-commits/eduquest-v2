'use client'

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { AnnouncementsBanner, type StudentAnnouncement } from '@/components/student/announcements-banner'

// Pops the student's live announcements over whatever page they land on first.
// Mounted in the student layout, so it runs once per full page load — client
// navigation keeps the layout mounted and doesn't re-open it. Each announcement
// pops only until the student dismisses it; the dashboard banner keeps showing
// it for the rest of its window. The feed comes from the same RPC as the
// dashboard, so targeting and the date window are still applied server-side.
const SEEN_KEY = 'eq-seen-announcements'

// undefined means the dashboard is still rendering; null means its read failed.
type DashboardFeed = StudentAnnouncement[] | null
const ProvideDashboardFeed = createContext<(feed: DashboardFeed) => void>(() => {})

export function StudentAnnouncementProvider({ children }: { children: ReactNode }) {
  const [feed, setFeed] = useState<DashboardFeed | undefined>()
  return (
    <ProvideDashboardFeed.Provider value={setFeed}>
      {children}
      <AnnouncementPopup dashboardFeed={feed} />
    </ProvideDashboardFeed.Provider>
  )
}

export function ShareDashboardAnnouncements({ feed }: { feed: DashboardFeed }) {
  const provide = useContext(ProvideDashboardFeed)
  useEffect(() => { provide(feed) }, [feed, provide])
  return null
}

function readSeen(): string[] {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

function writeSeen(ids: string[]) {
  // Capped so the key can't grow forever; old ids have long since expired.
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-100))) } catch {}
}

function AnnouncementPopup({ dashboardFeed }: { dashboardFeed: DashboardFeed | undefined }) {
  const t = useTranslations('student.widgets.popup')
  const [unseen, setUnseen] = useState<StudentAnnouncement[]>([])
  const onDashboard = usePathname() === '/student/dashboard'
  const resolved = useRef(false)

  useEffect(() => {
    if (resolved.current || (onDashboard && dashboardFeed === undefined)) return
    let cancelled = false
    function show(feed: StudentAnnouncement[]) {
      if (cancelled) return
      resolved.current = true
      const seen = new Set(readSeen())
      setUnseen(feed.filter(a => !seen.has(a.id)))
    }
    // Asked for once the page has rendered, so the popup never delays it.
    const timer = setTimeout(() => {
      if (onDashboard && dashboardFeed) {
        show(dashboardFeed)
        return
      }
      createClient().rpc('get_student_announcements').then(({ data, error }) => {
        show(error ? [] : ((data ?? []) as unknown as StudentAnnouncement[]))
      })
    }, 1200)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [dashboardFeed, onDashboard])

  function dismiss() {
    writeSeen([...readSeen(), ...unseen.map(a => a.id)])
    setUnseen([])
  }

  return (
    <Modal
      open={unseen.length > 0}
      onClose={dismiss}
      title={unseen.length > 1 ? t('titleMany', { count: unseen.length }) : t('titleOne')}
      size="lg"
    >
      <div className="space-y-4" dir="auto">
        <AnnouncementsBanner announcements={unseen} track />
        <div className="flex justify-end">
          <Button onClick={dismiss}>{t('dismiss')}</Button>
        </div>
      </div>
    </Modal>
  )
}
