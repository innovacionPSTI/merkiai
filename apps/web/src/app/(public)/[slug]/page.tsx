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
import { getPageWithSections } from '@merkiai/database'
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
