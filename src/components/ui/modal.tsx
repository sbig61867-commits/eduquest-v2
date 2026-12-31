'use client'

import { useEffect, useId, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

function CloseText() {
  const t = useTranslations('common.actions')
  return <span className="sr-only">{t('close')}</span>
}

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  icon?: ReactNode
  closeLabel?: string
  children: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /**
   * false: a click outside or Escape does not close it, only its own buttons
   * do. For a dialog showing something that cannot be shown again (a
   * temporary password).
   */
  dismissible?: boolean
}

export function Modal({ open, onClose, title, icon, closeLabel, children, size = 'md', dismissible = true }: ModalProps) {
  const titleId = useId()
  useEffect(() => {
    if (!open || !dismissible) return
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [open, onClose, dismissible])

  if (!open) return null

  const sizes = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  }

  return (
    // `overflow-y-auto` + `my-auto` instead of `items-center`: a flex item
    // centred with `items-center` in a non-scrolling fixed overlay overflows
    // EQUALLY above and below when it is taller than the viewport, and the
    // part above the top edge cannot be scrolled to. Measured on a 375x812
    // phone box: a 984px-tall modal rendered at -70..914, putting its action
    // buttons 69px below the screen with no way to reach them — every
    // "Create"/"Save"/"Cancel" button in the app was unreachable on a phone
    // for any modal taller than the screen. `my-auto` still centres it when
    // it fits, and lets the overlay scroll when it does not.
    <div className="academic-overlay fixed inset-0 z-50 flex justify-center p-4 overflow-y-auto overscroll-contain">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={dismissible ? onClose : undefined} />
      <div role="dialog" aria-labelledby={titleId} className={cn('academic-dialog relative my-auto bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl w-full', sizes[size])}>
        <div className="flex items-center justify-between p-5 border-b border-slate-800">
          <h3 id={titleId} className="text-white font-semibold text-lg">{icon && <span aria-hidden="true">{icon}</span>}{title}</h3>
          <button type="button" aria-label={closeLabel} onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors">
            {icon && !closeLabel && <CloseText />}
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}
