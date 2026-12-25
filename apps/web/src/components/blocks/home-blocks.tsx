/**
 * Registry de bloques del home (HU-217).
 *
 * Cada tipo de sección (`page_sections.section_type`) mapea a un componente
 * "bloque" que recibe `{ section, data }`. La página se renderiza recorriendo un
 * **preset de layout** (orden de tipos) y pintando cada bloque por el registry.
 *
 * Agregar un **Template** = un nuevo preset (orden) + un registry con variantes,
 * SIN tocar el código de rutas. Los datos vienen del repositorio/contexto y se
 * reutilizan tal cual; solo cambia la presentación.
 */
import type { ComponentType } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import type { getWebHomeData } from '@merkiai/database'
import { getTemplateHomeLayout, resolveBlockFields, getTemplateVariant } from '@merkiai/database'
import HeroCarousel from '@/components/home/HeroCarousel'
import FeaturedProducts from '@/components/home/FeaturedProducts'
import ServicesSection from '@/components/home/ServicesSection'
import NewsletterSection from '@/components/home/NewsletterSection'
import ContentSection from '@/components/sections/ContentSection'
import ColumnsSection from '@/components/sections/ColumnsSection'
import MediaBanner from '@/components/sections/MediaBanner'
import SpacerSection from '@/components/sections/SpacerSection'
import TextSection from '@/components/sections/TextSection'
import CardsSection from '@/components/sections/CardsSection'
import FaqSection from '@/components/sections/FaqSection'
import CtaSection from '@/components/sections/CtaSection'
import TestimonialsSection from '@/components/sections/TestimonialsSection'
import ProductCarousel from '@/components/sections/ProductCarousel'
import CollectionList from '@/components/sections/CollectionList'
import PartialRef from '@/components/sections/PartialRef'
import { formatDate } from '@merkiai/i18n'

export type HomeData = Awaited<ReturnType<typeof getWebHomeData>>
export type HomeSection = HomeData['homeSections'][number]

export interface BlockProps {
  /** Fila de `page_sections` para este tipo (settings/items). Puede faltar. */
  section?: HomeSection
  /** Datos compartidos del home (productos/blog/bestSellers/categorías). */
  data: HomeData
  /** Template activo (para defaults por bloque). */
  template?: string
  /** HU-122a · variantes elegidas por la tienda. */
  layoutVariants?: Record<string, string>
}

export type HomeBlock = ComponentType<BlockProps>

// ── Bloques ────────────────────────────────────────────────────────────────

function HeroBlock({ section }: BlockProps) {
  return <HeroCarousel items={section?.items ?? []} />
}

function FeaturedBlock({ section, data, template, layoutVariants }: BlockProps) {
  const f = resolveBlockFields('featured_products', section, template)
  const density = getTemplateVariant(template, 'product_grid', layoutVariants)
  return <FeaturedProducts products={data.featuredProducts} title={f.title as string | undefined} density={density} />
}

function ServicesBlock({ section }: BlockProps) {
  return <ServicesSection items={section?.items ?? []} />
}

function BestSellersBlock({ section, data, template }: BlockProps) {
  const { bestSellers, categories } = data
  const f = resolveBlockFields('best_sellers', section, template)
  return (
    <section className="bg-brand-cream-warm py-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row gap-16 items-center">
          <div className="flex-1">
            <h2 className="font-display text-brand-primary leading-none mb-8" style={{ fontSize: 'clamp(2.5rem, 6vw, 5rem)' }}>
              {(f.title as string) || 'Tienda'}
            </h2>
            <div className="space-y-4">
              {categories.map((cat) => (
                <div key={cat.id} className="border-b border-brand-primary/15 pb-4">
                  <Link href={`/shop?categoria=${cat.slug}`} className="font-brand text-brand-primary hover:text-brand-dark transition-colors flex items-center gap-2">
                    → {cat.name}
                  </Link>
                </div>
              ))}
            </div>
            <Link href="/shop" className="inline-block mt-8 bg-brand-primary text-brand-cream rounded-full px-8 py-3 font-brand font-medium hover:bg-brand-dark transition-colors">
              Ver todos los productos →
            </Link>
          </div>
          <div className="flex-1 grid grid-cols-2 gap-3">
            {bestSellers.map((product) => (
              <Link
                key={product.product_id}
                href={product.slug ? `/shop/${product.slug}` : '/shop'}
                className="group aspect-square rounded-2xl bg-brand-yellow/30 overflow-hidden relative"
              >
                {product.image_url ? (
                  <Image src={product.image_url} alt={product.product_name} fill className="object-cover transition-transform duration-500 group-hover:scale-105" sizes="(max-width: 768px) 45vw, 20vw" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-brand-primary/10 font-display text-4xl">🛍️</div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-brand-primary/70 to-transparent p-3 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                  <p className="font-brand text-brand-cream text-xs font-medium truncate">{product.product_name}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function HistoriaBlock({ section, template }: BlockProps) {
  const f = resolveBlockFields('historia', section, template)
  const title    = (f.title as string)    || 'Nuestra historia'
  const subtitle = (f.subtitle as string) || 'Nos mueve la excelencia y el cuidado en cada detalle, desde el origen hasta tus manos.'
  const ctaText  = (f.cta_text as string) || 'Conoce nuestra historia →'
  const ctaUrl   = (f.cta_url as string)  || '/nosotros'
  return (
    <section className="relative py-40 overflow-hidden bg-brand-dark">
      <div className="absolute inset-0 bg-brand-text/60" />
      <div className="relative z-10 text-center px-6">
        <h2 className="font-display text-brand-cream leading-none mb-6" style={{ fontSize: 'clamp(3rem, 8vw, 7rem)' }}>{title}</h2>
        <p className="font-brand text-brand-cream/70 max-w-xl mx-auto mb-8">{subtitle}</p>
        <Link href={ctaUrl} className="inline-block border border-brand-cream text-brand-cream rounded-full px-8 py-3 font-brand font-medium hover:bg-brand-cream/10 transition-colors">{ctaText}</Link>
      </div>
    </section>
  )
}

function BlogPreviewBlock({ data }: BlockProps) {
  const posts = data.blogPosts
  if (posts.length === 0) return null
  return (
    <section className="py-24 bg-brand-yellow-pale">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row gap-12 items-start">
          <div className="lg:w-2/5 bg-brand-yellow rounded-3xl p-10 flex flex-col justify-between min-h-64">
            <h2 className="font-display text-brand-primary leading-none" style={{ fontSize: 'clamp(2.5rem, 5vw, 4.5rem)' }}>Del<br />blog</h2>
            <Link href="/blog" className="inline-block mt-6 border border-brand-primary text-brand-primary rounded-full px-6 py-2 font-brand text-sm hover:bg-brand-primary hover:text-brand-cream transition-colors">Ver más →</Link>
          </div>
          <div className="flex-1 space-y-6">
            {posts.map((post) => (
              <article key={post.id} className="border-b border-brand-primary/15 pb-6 last:border-0">
                <p className="font-brand text-xs text-brand-primary/40 mb-1">
                  {post.published_at ? formatDate(post.published_at, { day: 'numeric', month: 'long', year: 'numeric' }) : ''}
                </p>
                <h3 className="font-brand font-semibold text-brand-primary text-lg mb-2">{post.title}</h3>
                {post.excerpt && <p className="font-brand text-sm text-brand-primary/60 mb-3 line-clamp-2">{post.excerpt}</p>}
                <Link href={`/blog/${post.slug}`} className="font-brand text-sm text-brand-primary underline hover:no-underline">Leer más →</Link>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function NewsletterBlock({ section, template }: BlockProps) {
  const f = resolveBlockFields('newsletter', section, template)
  return (
    <NewsletterSection
      title={f.title as string | undefined}
      subtitle={f.subtitle as string | undefined}
      ctaLabel={f.cta_label as string | undefined}
    />
  )
}

// HU-252 · bloques genéricos — reusan los componentes de sección (CMS/home).
function ContentSectionBlock({ section }: BlockProps) {
  return section ? <ContentSection section={section} /> : null
}
function ColumnsBlock({ section }: BlockProps) {
  return section ? <ColumnsSection section={section} items={section.items ?? []} /> : null
}
function MediaBannerBlock({ section }: BlockProps) {
  return section ? <MediaBanner section={section} /> : null
}
function SpacerBlock({ section }: BlockProps) {
  return section ? <SpacerSection section={section} /> : null
}

// HU-254 · tipos "de página CMS" también disponibles en el home (orden libre).
function TextBlock({ section }: BlockProps) {
  return section ? <TextSection section={section} /> : null
}
function CardsBlock({ section }: BlockProps) {
  return section ? <CardsSection section={section} items={section.items ?? []} /> : null
}
function FaqBlock({ section }: BlockProps) {
  return section ? <FaqSection section={section} items={section.items ?? []} /> : null
}
function CtaBlock({ section }: BlockProps) {
  return section ? <CtaSection section={section} /> : null
}
function TestimonialsBlock({ section }: BlockProps) {
  return section ? <TestimonialsSection section={section} items={section.items ?? []} /> : null
}
// HU-286 v2 · carrusel de productos (server component async: fetchea su fuente).
async function ProductCarouselBlock({ section, template }: BlockProps) {
  return <ProductCarousel section={section as never} template={template} />
}
// HU-355 · listado dinámico de colección (server component async: fetchea registros).
async function CollectionListBlock({ section, template }: BlockProps) {
  return <CollectionList section={section as never} template={template} />
}
// HU-356 · bloque global (partial) referenciado.
async function PartialRefBlock({ section }: BlockProps) {
  return <PartialRef section={section as never} />
}

// ── Registry + preset ────────────────────────────────────────────────────────

const DEFAULT_BLOCKS: Record<string, HomeBlock> = {
  hero:              HeroBlock,
  featured_products: FeaturedBlock,
  services:          ServicesBlock,
  best_sellers:      BestSellersBlock,
  historia:          HistoriaBlock,
  blog_preview:      BlogPreviewBlock,
  newsletter:        NewsletterBlock,
  // HU-252 · bloques genéricos de layout
  content_section:   ContentSectionBlock,
  columns:           ColumnsBlock,
  media_banner:      MediaBannerBlock,
  spacer:            SpacerBlock,
  // HU-254 · tipos CMS disponibles también en el home (orden libre)
  text:              TextBlock,
  cards:             CardsBlock,
  faq:               FaqBlock,
  cta:               CtaBlock,
  testimonials:      TestimonialsBlock,
  // HU-286 v2 · carrusel de productos (async server component)
  product_carousel:  ProductCarouselBlock as unknown as HomeBlock,
  collection_list:   CollectionListBlock as unknown as HomeBlock,
  partial_ref:       PartialRefBlock as unknown as HomeBlock,
}

/** Registry de bloques para un template (hoy solo 'default'). */
export function getHomeBlocks(_template = 'default'): Record<string, HomeBlock> {
  return DEFAULT_BLOCKS
}

/**
 * Orden de bloques del home para un template.
 * El preset (orden de tipos) es fuente de verdad del contrato de bloques
 * (`@merkiai/database/blocks/schema`); aquí solo se mapea tipo → componente.
 */
export function getHomeLayout(template = 'default'): string[] {
  return [...getTemplateHomeLayout(template)]
}
