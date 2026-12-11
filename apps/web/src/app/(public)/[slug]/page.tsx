/**
 * Ruta dinámica para páginas CMS gestionadas desde el admin.
 *
 * Funcionamiento:
 *   1. Busca la página por slug en la tabla `pages`
 *   2. Carga sus secciones + ítems con getPageWithSections()
 *   3. Renderiza cada sección con SectionRenderer
 *
 * Las rutas explícitas (/, /shop, /blog, /checkout, /account…)
 * tienen prioridad sobre esta ruta dinámica en Next.js.
 *
 * No contiene ningún string específico de café o dominio.
 */
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getPageWithSections, canViewPage, normalizePageAccess, hasActiveMembership, viewerGroupIds } from '@merkiai/database'
import Link from 'next/link'
import { stackServerApp } from '@/stack'
import { getT } from '@/lib/i18n-server'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import { isPreviewMode } from '@/lib/preview'
import SectionRenderer from '@/components/sections/SectionRenderer'
import { groupSectionsIntoRows, cellSpanClass, cellResponsiveClasses } from '@/lib/section-rows'
import { pageStyleVars } from '@/lib/page-style'
import { getRequestCatalogDb } from '@/lib/tenant-db'
import PreviewBanner from '@/components/PreviewBanner'
import { localizeOne, alternatesFor } from '@/lib/request-locale'

export const dynamic = 'force-dynamic'

interface Props {
  params: Promise<{ slug: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const db = await getRequestCatalogDb()
  const raw = await getPageWithSections(slug, true, db).catch(() => null)
  if (!raw) return {}
  // HU-463/462 · título y descripción traducidos + canónica/hreflang por idioma.
  const page = (await localizeOne(db, 'page', raw)) ?? raw

  const og = (raw as { og_image_url?: string | null }).og_image_url
  // HU-343 · las páginas de intranet no se indexan.
  if (normalizePageAccess((raw as { access?: unknown }).access) !== 'public') return { title: page.meta_title ?? page.label, robots: { index: false, follow: false } }
  return {
    title: page.meta_title ?? page.label,
    description: page.meta_description ?? undefined,
    alternates: await alternatesFor(`/${slug}`).catch(() => undefined),
    // HU-324 · Open Graph por página (landing/campañas).
    openGraph: {
      title: page.meta_title ?? page.label,
      description: page.meta_description ?? undefined,
      ...(og ? { images: [{ url: og, width: 1200, height: 630 }] } : {}),
    },
    ...(og ? { twitter: { card: 'summary_large_image' as const, images: [og] } } : {}),
  }
}

export default async function CmsPage({ params }: Props) {
  const { slug } = await params
  const preview = await isPreviewMode()
  const ctx = await getStoreContext().catch(() => null)
  if (!ctx) notFound()

  // Preview (HU-128): cliente-máquina (is_admin) ve página/secciones/ítems
  // deshabilitados; `onlyEnabled=false` incluye lo que está en borrador.
  const db = preview ? getMachineDb(ctx.tenantId) : ctx.db
  const pageData = await getPageWithSections(slug, !preview, db).catch(() => null)
  if (!pageData) notFound()
  // HU-372 · las REGIONES de chrome (header/footer) son páginas reservadas: se
  // consumen desde StoreShell, nunca se enrutan por su slug (ni en preview).
  if ((pageData as { page_type?: string }).page_type === 'region') notFound()

  // E23 · HU-343 · intranet: páginas solo con sesión o solo para miembros (E20).
  const access = normalizePageAccess((pageData as { access?: unknown }).access)
  if (access !== 'public' && !preview) {
    const user = await stackServerApp.getUser().catch(() => null)
    const email = user?.primaryEmail ?? null
    const gate = canViewPage(access, {
      signedIn: !!email,
      activeMember: email && access === 'members' ? await hasActiveMembership(getMachineDb(ctx.tenantId), email) : false,
      groupIds: email && access === 'groups' ? await viewerGroupIds(getMachineDb(ctx.tenantId), ctx.tenantId, email) : [],
    }, (pageData as { access_groups?: unknown }).access_groups)
    if (!gate.ok) {
      const t = await getT('web.intranet')
      return (
        <div className="bg-brand-cream min-h-screen pt-24 pb-16">
          <div role="status" className="max-w-md mx-auto px-4 sm:px-6 rounded-2xl bg-white p-8 shadow-sm text-center space-y-3">
            <h1 className="font-display text-brand-primary text-2xl">{t(gate.reason === 'login' ? 'login_title' : gate.reason === 'group' ? 'group_title' : 'members_title')}</h1>
            <p className="font-brand text-sm text-brand-primary/70">{t(gate.reason === 'login' ? 'login_hint' : gate.reason === 'group' ? 'group_hint' : 'members_hint')}</p>
            {gate.reason === 'login'
              ? <Link href={`/login?returnTo=${encodeURIComponent(`/${slug}`)}`} className="inline-block rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('login_cta')}</Link>
              : gate.reason === 'group'
                ? <Link href="/" className="inline-block rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('home_cta')}</Link>
                : <Link href="/membresias" className="inline-block rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('members_cta')}</Link>}
          </div>
        </div>
      )
    }
  }

  return (
    <div className="bg-brand-cream min-h-screen pt-16" style={pageStyleVars((pageData as { style?: unknown }).style)}>
      {preview && <PreviewBanner />}
      {/* HU-351 · agrupa en Filas/Columnas (opt-in). Sin row_id = fila full-width
          (idéntico a antes). Con row_id = grilla de 12 que apila en móvil. */}
      {groupSectionsIntoRows(pageData.sections).map((row, ri) => {
        const hiddenStyle = { opacity: 0.55, outline: '2px dashed #d97706', outlineOffset: -2 } as const
        if (row.single) {
          const section = row.cells[0].section
          return (
            <div key={section.id} className={cellResponsiveClasses(section.settings) || undefined} style={section.enabled === false ? hiddenStyle : undefined}>
              <SectionRenderer section={section} pageKey={pageData.key} whatsappNumber={ctx.config?.whatsapp_number} />
            </div>
          )
        }
        return (
          <div
            key={`row-${row.rowId}-${ri}`}
            className="mx-auto px-4 py-2 grid grid-cols-1 lg:grid-cols-12 items-start"
            style={{ maxWidth: 'var(--page-max, 80rem)', gap: 'var(--page-space, 1.5rem)' }}
          >
            {row.cells.map(({ section, span }) => (
              <div key={section.id} className={`${cellSpanClass(span)} ${cellResponsiveClasses(section.settings)}`.trim()} style={section.enabled === false ? hiddenStyle : undefined}>
                <SectionRenderer section={section} pageKey={pageData.key} whatsappNumber={ctx.config?.whatsapp_number} />
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
