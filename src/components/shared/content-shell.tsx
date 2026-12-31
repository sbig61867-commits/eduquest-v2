'use client'

import { useLayoutEffect } from 'react'
import { useLocale } from 'next-intl'
import { dirFor, toLocale } from '@/i18n/config'
import { useUIStore } from '@/stores/ui-store'
import { cn } from '@/lib/utils'

// Wraps dashboard page content: no sidebar offset on mobile (drawer overlays),
// offset matching the collapsible sidebar width on desktop.
export function ContentShell({ children, role }: { children: React.ReactNode; role?: 'owner' | 'institution' | 'center' | 'teacher' | 'student' }) {
  const { sidebarOpen } = useUIStore()
  const locale = toLocale(useLocale())

  // Client-side login can change the tenant locale without remounting <html>.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.lang = locale
    root.dir = dirFor(locale)
  }, [locale])

  return (
    <div className={cn('academic-shell', role && `academic-role-${role}`, 'transition-[padding] duration-200', sidebarOpen ? 'lg:ps-64' : 'lg:ps-16')}>
      {children}
    </div>
  )
}
