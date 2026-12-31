import { Suspense, type ReactNode } from 'react'
import { getTranslations } from 'next-intl/server'
import { MemberLookup } from './users-client'

// Keep lookup usable while the three directory reads stream in parallel.
export default async function DirectoryLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('superAdmin.users')
  const common = await getTranslations('common.state')
  return (
    <div className="space-y-6">
      <h2 className="text-h2 font-bold text-fg">{t('title')}</h2>
      <MemberLookup />
      <Suspense fallback={<p role="status">{common('loading')}</p>}>
        {children}
      </Suspense>
    </div>
  )
}
