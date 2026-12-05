import Link from 'next/link'
import type { Metadata } from 'next'
import { getT } from '@/lib/i18n-server'

export const metadata: Metadata = { title: 'Confirmando pago', robots: { index: false } }

/** E20 · HU-312 · retorno de la pasarela. La fuente de verdad es el webhook; aquí no se lee estado por URL. */
export default async function MembershipStatusPage() {
  const t = await getT('web.memberships')
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div role="status" className="max-w-md mx-auto px-4 sm:px-6 rounded-2xl bg-white p-8 shadow-sm text-center space-y-3">
        <h1 className="font-display text-brand-primary text-2xl">{t('status_title')}</h1>
        <p className="font-brand text-sm text-brand-primary/70">{t('status_hint')}</p>
        <Link href="/account" className="inline-block rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('go_account')}</Link>
      </div>
    </div>
  )
}
