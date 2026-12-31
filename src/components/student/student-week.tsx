'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { loadStudentSchedule } from '@/lib/schedules-data'
import { DAY_INDEXES, formatTime, slotsForDay, type ScheduleSlot } from '@/components/schedules/types'

export function StudentWeek() {
  const t = useTranslations('student.dashboard')
  const days = useTranslations('common.days')

  const [day, setDay] = useState<number | null>(null)
  const [slots, setSlots] = useState<ScheduleSlot[] | null>(null)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  async function choose(index: number) {
    setDay(index)
    if (slots || pending.current) return
    pending.current = true
    setFailed(false)
    try {
      setSlots(await loadStudentSchedule(createClient(), true))
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
    }
  }
  const selected = day === null || !slots ? [] : slotsForDay(slots, day)
  return (
    <section className="desk-week">
      <header>
        <h3 className="font-semibold">{t('week')}</h3>
        <Link href="/student/schedule" prefetch={false}>{t('fullWeek')}</Link>
      </header>
      <div className="desk-days">
        {DAY_INDEXES.map(index => (
          <button key={index} type="button" aria-pressed={day === index} onClick={() => void choose(index)}>
            {days(`${index}`)}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="text-body-sm text-fg-2">
        {day === null ? t('chooseDay') : failed ? t('weekError') : !slots ? t('weekPending') :
          !selected.length ? t('freeDay') : selected.map(slot => (
            <div className="desk-slot" key={slot.id}>
              <strong>{slot.title}</strong>
              <span>{[slot.group_name, slot.teacher_name, slot.location].filter(Boolean).join(' · ')}</span>
              <bdi dir="ltr">{formatTime(slot.start_time)} – {formatTime(slot.end_time)}</bdi>
            </div>
          ))}
      </div>
    </section>
  )
}
