import type { Metadata } from 'next'
import { getPageWithSections } from '@merkiai/database'
import Link from 'next/link'
import { getT } from '@/lib/i18n-server'
import { CookieSettingsButton } from '@/components/consent/ConsentProvider'
import { getStoreContext } from '@/lib/store-context'
import LegalPage from '@/components/legal/LegalPage'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getStoreContext().catch(() => null)
  const config = ctx?.config ?? null
  const page = ctx ? await getPageWithSections('privacy', true, ctx.db).catch(() => null) : null
  return {
    title: page?.meta_title ?? `Política de privacidad | ${config?.store_name ?? 'Mi Tienda'}`,
    description: page?.meta_description ?? undefined,
    robots: { index: true, follow: true },
  }
}

export default async function PrivacidadPage() {
  const ctx = await getStoreContext().catch(() => null)
  const config = ctx?.config ?? null
  const page = ctx ? await getPageWithSections('privacy', true, ctx.db).catch(() => null) : null

  // Extraer contenido del primer section_type='text' (seed de migración 18)
  const textSection = page?.sections?.find((s) => s.section_type === 'text')
  const content = textSection?.body ?? config?.privacy_content ?? null

  const t = await getT('web.consent')
  return (
    <>
      <LegalPage
        title={textSection?.title ?? 'Política de privacidad'}
        content={content}
        storeName={config?.store_name ?? 'Mi Tienda'}
      />
      {/* HU-151/152 · derechos del titular y preferencias de cookies. */}
      <section aria-labelledby="tus-datos" className="max-w-3xl mx-auto px-4 sm:px-6 pb-16 -mt-6">
        <div className="rounded-2xl bg-white p-6 shadow-sm space-y-3">
          <h2 id="tus-datos" className="font-display text-xl text-brand-primary">{t('rights_title')}</h2>
          <p className="font-brand text-sm text-brand-primary/70">{t('rights_body')}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/account/settings" className="rounded-full border border-brand-primary/30 px-4 py-2 font-brand text-sm text-brand-primary hover:bg-brand-primary/5">{t('rights_link')}</Link>
            <CookieSettingsButton label={t('settings_link')} className="rounded-full border border-brand-primary/30 px-4 py-2 font-brand text-sm text-brand-primary hover:bg-brand-primary/5" />
          </div>
        </div>
      </section>
    </>
  )
}
