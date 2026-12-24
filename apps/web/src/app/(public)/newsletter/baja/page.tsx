/**
 * HU-163 · Baja del boletín desde el enlace personal de cada envío (sin iniciar
 * sesión). Se confirma con un botón (un GET nunca da de baja: los antivirus de
 * correo abren los enlaces). Muestra el correo enmascarado.
 */
import type { Metadata } from 'next'
import { findSubscriberByToken } from '@merkiai/database'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'
import UnsubscribeButton from './UnsubscribeButton'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Baja del boletín', robots: { index: false, follow: false } }

const mask = (email: string) => { const [u, d] = email.split('@'); return `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${d}` }

export default async function NewsletterUnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const t = await getT('web.newsletter_unsubscribe')
  const { t: token = '' } = await searchParams
  const ctx = await getStoreContext().catch(() => null)
  const sub = ctx ? await findSubscriberByToken(getMachineDb(ctx.tenantId), ctx.tenantId, token).catch(() => null) : null
  const store = ctx?.config?.store_name ?? ''

  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-xl mx-auto px-4 sm:px-6">
        <h1 className="font-display text-brand-primary text-3xl mb-6">{t('title')}</h1>
        <section className="rounded-2xl bg-white p-6 shadow-sm space-y-4 font-brand text-brand-primary/80">
          {!sub ? <p role="status">{t('not_found')}</p>
            : !sub.active ? <p role="status">{t('already')}</p>
            : (<>
                <p>{t('intro', { store, email: mask(sub.email) })}</p>
                <UnsubscribeButton token={token} labels={{ confirm: t('confirm'), done: t('done'), error: t('error') }} />
              </>)}
        </section>
      </div>
    </div>
  )
}
