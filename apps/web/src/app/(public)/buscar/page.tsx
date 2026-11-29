import Link from 'next/link'
import type { Metadata } from 'next'
import { searchSite, normalizeQuery, type SearchKind } from '@merkiai/database'
import { getStoreContext } from '@/lib/store-context'
import { getT } from '@/lib/i18n-server'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Buscar', robots: { index: false, follow: true } }

const KIND_KEY: Record<SearchKind, string> = { page: 'kind_page', post: 'kind_post', record: 'kind_record', product: 'kind_product' }

/** E23 · HU-342 · buscador del sitio: páginas públicas, blog, colecciones y productos. */
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const t = await getT('web.search')
  const q = normalizeQuery((await searchParams).q)
  const ctx = await getStoreContext().catch(() => null)
  const results = ctx && q.length >= 2 ? await searchSite(ctx.db, q).catch(() => []) : []
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
        <h1 className="font-display text-brand-primary text-3xl">{t('title')}</h1>
        <form role="search" action="/buscar" method="get" className="flex gap-2">
          <label htmlFor="site-q" className="sr-only">{t('label')}</label>
          <input id="site-q" name="q" type="search" defaultValue={q} minLength={2} maxLength={80} placeholder={t('placeholder')}
            className="flex-1 border border-brand-primary/20 rounded-full px-5 py-2.5 font-brand text-sm text-brand-primary bg-white focus:outline-none focus:border-brand-primary" />
          <button type="submit" className="rounded-full bg-brand-primary px-5 py-2.5 font-brand text-sm text-brand-cream">{t('submit')}</button>
        </form>
        {q.length >= 2 && (
          <p role="status" className="font-brand text-sm text-brand-primary/60">{results.length ? t('count', { n: results.length, q }) : t('empty', { q })}</p>
        )}
        <ul className="space-y-3">
          {results.map((r) => (
            <li key={r.url} className="rounded-2xl bg-white p-5 shadow-sm">
              <p className="font-brand text-[11px] uppercase tracking-wide text-brand-primary/50">{t(KIND_KEY[r.kind])}</p>
              <Link href={r.url} className="font-display text-lg text-brand-primary underline-offset-2 hover:underline">{r.title}</Link>
              {r.excerpt && <p className="font-brand text-sm text-brand-primary/70 mt-1">{r.excerpt}</p>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
