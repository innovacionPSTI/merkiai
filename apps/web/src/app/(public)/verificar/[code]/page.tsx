/**
 * HU-323 · Verificación pública de un certificado por su código. Muestra solo lo
 * necesario para validarlo (titular, documento enmascarado, título, fecha, vigencia).
 */
import type { Metadata } from 'next'
import { getPublicCertificate } from '@merkiai/database'
import { formatDate } from '@merkiai/i18n'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'
import { getRequestLocale } from '@/lib/request-locale'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Verificación de certificado', robots: { index: false, follow: false } }

export default async function VerifyCertificatePage({ params }: { params: Promise<{ code: string }> }) {
  const t = await getT('web.certificates')
  const { code } = await params
  const ctx = await getStoreContext().catch(() => null)
  const cert = ctx ? await getPublicCertificate(getMachineDb(ctx.tenantId), ctx.tenantId, decodeURIComponent(code).toUpperCase()).catch(() => null) : null
  const { locale } = await getRequestLocale().catch(() => ({ locale: 'es-CO' as string | null }))
  const fmt = (s: string) => formatDate(s, { day: 'numeric', month: 'long', year: 'numeric', locale: locale ?? undefined })

  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-xl mx-auto px-4 sm:px-6">
        <h1 className="font-display text-brand-primary text-3xl mb-6">{t('title')}</h1>
        {!cert ? (
          <p role="status" className="rounded-2xl bg-white p-6 shadow-sm font-brand text-brand-primary/80">{t('not_found')}</p>
        ) : (
          <section aria-labelledby="cert-state" className="rounded-2xl bg-white p-6 shadow-sm space-y-4">
            <p id="cert-state" className={`inline-block rounded-full px-3 py-1 font-brand text-sm font-semibold ${cert.valid ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
              {cert.valid ? t('valid') : cert.revoked ? t('revoked') : t('invalid')}
            </p>
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 font-brand text-sm">
              <dt className="text-brand-primary/50">{t('holder')}</dt><dd className="text-brand-primary font-semibold">{cert.holderName}</dd>
              {cert.holderDocument && (<><dt className="text-brand-primary/50">{t('document')}</dt><dd className="text-brand-primary">{cert.holderDocument}</dd></>)}
              <dt className="text-brand-primary/50">{t('certificate')}</dt><dd className="text-brand-primary">{cert.title}</dd>
              <dt className="text-brand-primary/50">{t('issued')}</dt><dd className="text-brand-primary">{fmt(cert.issuedAt)}</dd>
              {ctx?.config?.store_name && (<><dt className="text-brand-primary/50">{t('issuer')}</dt><dd className="text-brand-primary">{ctx.config.store_name}</dd></>)}
              <dt className="text-brand-primary/50">{t('code')}</dt><dd className="text-brand-primary font-mono">{cert.code}</dd>
              {cert.revokedAt && (<><dt className="text-brand-primary/50">{t('revoked_on')}</dt><dd className="text-red-700">{fmt(cert.revokedAt)}</dd></>)}
            </dl>
          </section>
        )}
      </div>
    </div>
  )
}
