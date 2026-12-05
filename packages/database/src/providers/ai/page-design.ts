/**
 * HU-224a · «Vestir la web»: de un encargo a una PÁGINA EN BORRADOR (CU-IA-02).
 *
 * La IA elige la estructura (bloques de una lista cerrada) y redacta sus textos e
 * ítems; NUNCA imágenes, colores, enlaces externos ni testimonios (serían reseñas
 * inventadas). El servidor convierte la salida validada en un paquete de página
 * (HU-255) y lo importa como página nueva con `enabled=false`: el comerciante la
 * revisa en la vista previa y la publica si quiere.
 */
import type { AITaskInput } from './pipeline'
import type { OutputSpec } from './output'
import { getBlockSchema, type BlockField } from '../../blocks/schema'
import { PAGE_PACKAGE_KIND, PAGE_PACKAGE_VERSION, PACKAGE_ITEM_COLS, type PagePackage, type PagePackageSection } from '../../queries/page-package'

/**
 * Bloques que la IA puede usar. Excluidos: hero/media_banner (exigen imágenes),
 * testimonials (serían opiniones falsas), services (íconos), form (datos
 * personales), y bloques técnicos (spacer, partial_ref, whatsapp…).
 */
export const PAGE_AI_BLOCKS = [
  'content_section', 'text', 'cards', 'columns', 'faq', 'cta',
  'featured_products', 'best_sellers', 'blog_preview', 'newsletter',
] as const
export type PageAIBlock = (typeof PAGE_AI_BLOCKS)[number]

/** Ajustes fijos por bloque cuando lo crea la IA (sin imagen → solo texto). */
const AI_BLOCK_SETTINGS: Partial<Record<PageAIBlock, Record<string, unknown>>> = {
  content_section: { layout: 'text-only' },
  columns: { columns: '3' },
}

const TEXT_TYPES: BlockField['type'][] = ['text', 'textarea', 'richtext']
const LEN: Record<string, number> = { text: 120, textarea: 400, richtext: 1500 }

const ITEM_SPEC: OutputSpec = {
  title: { type: 'string', description: 'Título del ítem (tarjeta, columna).', maxLength: 120 },
  description: { type: 'string', description: 'Texto del ítem.', maxLength: 400 },
  question: { type: 'string', description: 'Pregunta (solo en «faq»).', maxLength: 160 },
  answer: { type: 'string', description: 'Respuesta (solo en «faq»).', maxLength: 600 },
  cta_text: { type: 'string', description: 'Texto del enlace del ítem (opcional).', maxLength: 40 },
}

export const PAGE_DRAFT_SPEC: OutputSpec = {
  page_label: { type: 'string', description: 'Nombre corto de la página (menú).', maxLength: 60, minLength: 2, required: true },
  meta_title: { type: 'string', description: 'Título para buscadores (máx. 60 caracteres).', maxLength: 70 },
  meta_description: { type: 'string', description: 'Meta descripción (máx. 155 caracteres).', maxLength: 170 },
  sections: {
    type: 'object_list', description: 'Bloques de la página en orden (3 a 7).', maxItems: 8, required: true,
    item: {
      type: { type: 'string', description: 'Tipo de bloque.', maxLength: 40, enum: PAGE_AI_BLOCKS, required: true },
      title: { type: 'string', description: 'Título del bloque.', maxLength: 120 },
      subtitle: { type: 'string', description: 'Subtítulo o bajada.', maxLength: 400 },
      body: { type: 'string', description: 'Contenido en párrafos (solo text y content_section).', maxLength: 1500 },
      cta_label: { type: 'string', description: 'Texto del botón (cta, content_section, newsletter).', maxLength: 40 },
      items: { type: 'object_list', description: 'Ítems (cards: 3–4, columns: 3, faq: 4–6).', maxItems: 8, item: ITEM_SPEC },
    },
  },
}

export interface PageDraftParams {
  brief: string
  tone?: string
  locale: string
  storeName?: string
  /** La tienda vende productos (permite bloques de catálogo). */
  hasProducts: boolean
  hasBlog: boolean
}

export interface PageDraftRaw {
  page_label: string
  meta_title?: string
  meta_description?: string
  sections: Array<{ type: PageAIBlock; title?: string; subtitle?: string; body?: string; cta_label?: string; items?: Array<Record<string, string>> }>
}

export function pageDraftTask(p: PageDraftParams): AITaskInput<PageDraftRaw> {
  const allowed = PAGE_AI_BLOCKS.filter((b) =>
    (p.hasProducts || !['featured_products', 'best_sellers'].includes(b)) && (p.hasBlog || b !== 'blog_preview'))
  const catalog = allowed.map((b) => `- ${b}: ${getBlockSchema(b)?.description ?? ''}`).join('\n')
  return {
    task: 'site_design',
    instructions: [
      `Tarea: proponer una página del sitio de la tienda${p.storeName ? ` «${p.storeName.slice(0, 80)}»` : ''} a partir del encargo del comerciante.`,
      `Idioma de salida: ${p.locale}.`,
      `Usa entre 3 y 7 bloques y SOLO estos tipos:\n${catalog}`,
      'Los bloques de productos y blog muestran datos reales de la tienda: para ellos escribe solo el título.',
      'No inventes datos concretos que no estén en el encargo: precios, descuentos, cifras, fechas, direcciones, teléfonos, premios, certificaciones, nombres de clientes ni opiniones.',
      'No incluyas enlaces, HTML, emojis ni datos de contacto.',
      p.tone ? 'Ajusta el estilo al tono de marca indicado en los datos.' : 'Usa un tono claro y profesional.',
    ].join('\n'),
    data: [
      { label: 'encargo', text: p.brief.slice(0, 3000) },
      ...(p.tone ? [{ label: 'tono_de_marca', text: p.tone.slice(0, 300) }] : []),
    ],
    output: { name: 'page_draft', description: 'Estructura y textos de la página', spec: PAGE_DRAFT_SPEC },
  }
}

/** Convierte la propuesta VALIDADA en un paquete de página (HU-255). PURO. */
export function aiPageToPackage(raw: PageDraftRaw, opts: { hasProducts: boolean; hasBlog: boolean }): PagePackage {
  const sections: PagePackageSection[] = []
  for (const s of raw.sections ?? []) {
    if (!PAGE_AI_BLOCKS.includes(s.type)) continue
    if (!opts.hasProducts && (s.type === 'featured_products' || s.type === 'best_sellers')) continue
    if (!opts.hasBlog && s.type === 'blog_preview') continue
    const schema = getBlockSchema(s.type)
    if (!schema) continue
    const row: Record<string, unknown> = { section_type: s.type, enabled: true, order_index: sections.length }
    const settings: Record<string, unknown> = { ...(AI_BLOCK_SETTINGS[s.type] ?? {}) }
    const src = s as unknown as Record<string, unknown>
    for (const [key, f] of Object.entries(schema.fields)) {
      if (!TEXT_TYPES.includes(f.type)) continue
      const v = typeof src[key] === 'string' ? (src[key] as string).trim().slice(0, LEN[f.type]) : ''
      if (!v) continue
      if (f.storage === 'column') row[f.key ?? key] = v
      else if (f.storage === 'settings') settings[f.key ?? key] = v
    }
    row.settings = settings
    const items: Record<string, unknown>[] = []
    if (schema.items) {
      for (const it of (s.items ?? []).slice(0, 8)) {
        const item: Record<string, unknown> = { item_type: schema.items.itemType, enabled: true, order_index: items.length }
        const meta: Record<string, unknown> = {}
        for (const [key, f] of Object.entries(schema.items.fields)) {
          if (!TEXT_TYPES.includes(f.type)) continue
          const v = typeof it[key] === 'string' ? it[key].trim().slice(0, LEN[f.type]) : ''
          if (!v) continue
          const col = f.key ?? key
          if (f.storage === 'column' && (PACKAGE_ITEM_COLS as readonly string[]).includes(col)) item[col] = v
          else if (f.storage === 'metadata') meta[col] = v
        }
        if (Object.keys(meta).length) item.metadata = meta
        if (Object.keys(item).length > 3) items.push(item)
      }
    }
    sections.push({ ...row, items } as PagePackageSection)
  }
  return {
    kind: PAGE_PACKAGE_KIND,
    schema_version: PAGE_PACKAGE_VERSION,
    page: { label: raw.page_label, page_type: 'content', meta_title: raw.meta_title ?? null, meta_description: raw.meta_description ?? null },
    sections,
  }
}

/** Slug a partir del nombre (a-z, 0-9, guiones). PURO. */
export function slugFromLabel(label: string): string {
  return label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'pagina'
}

/** ¿La tienda tiene productos activos / entradas de blog publicadas? (para ofrecer esos bloques). */
export async function storeContentFlags(db: import('../../client').Db): Promise<{ hasProducts: boolean; hasBlog: boolean }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = db as any
  const [p, b] = await Promise.all([
    t.from('products').select('id', { count: 'exact', head: true }).eq('active', true).then((r: { count: number | null }) => (r.count ?? 0) > 0).catch(() => true),
    t.from('blog_posts').select('id', { count: 'exact', head: true }).eq('published', true).then((r: { count: number | null }) => (r.count ?? 0) > 0).catch(() => false),
  ])
  return { hasProducts: p, hasBlog: b }
}

// ── HU-224c · plan de sitio (varias páginas) ─────────────────────────────────

export const SITE_PLAN_MAX_PAGES = 5

export const SITE_PLAN_SPEC: OutputSpec = {
  summary: { type: 'string', description: 'Resumen en una frase del sitio propuesto.', maxLength: 240 },
  pages: {
    type: 'object_list', description: `Páginas a crear (1 a ${SITE_PLAN_MAX_PAGES}), sin repetir las existentes.`, maxItems: SITE_PLAN_MAX_PAGES, required: true,
    item: {
      label: { type: 'string', description: 'Nombre corto de la página (menú).', maxLength: 40, minLength: 2, required: true },
      purpose: { type: 'string', description: 'Qué debe contar y lograr esta página (será su encargo).', maxLength: 600, minLength: 15, required: true },
    },
  },
}

export interface SitePlan { summary?: string; pages: Array<{ label: string; purpose: string }> }

export function sitePlanTask(p: { brief: string; existingPages: string[]; locale: string; storeName?: string }): AITaskInput<SitePlan> {
  return {
    task: 'site_design',
    instructions: [
      `Tarea: planear las páginas de contenido del sitio de la tienda${p.storeName ? ` «${p.storeName.slice(0, 80)}»` : ''} según el encargo.`,
      `Idioma de salida: ${p.locale}.`,
      `Propón entre 1 y ${SITE_PLAN_MAX_PAGES} páginas útiles (p. ej. Nosotros, Cómo comprar, Envíos y devoluciones, Preguntas frecuentes, Contacto). No propongas la tienda, el carrito ni el blog: ya existen.`,
      'No repitas páginas que ya existen (lista en los datos). Para cada página escribe un encargo claro de qué contar; no inventes datos concretos que no estén en el encargo.',
    ].join('\n'),
    data: [
      { label: 'encargo', text: p.brief.slice(0, 3000) },
      { label: 'paginas_existentes', text: p.existingPages.slice(0, 40).map((x) => x.slice(0, 60)).join(', ') || '(ninguna)', pii: 'keep' },
    ],
    output: { name: 'site_plan', description: 'Plan de páginas del sitio', spec: SITE_PLAN_SPEC },
  }
}

/** Quita páginas que ya existen (por nombre o slug) y duplicadas. PURO. */
export function filterSitePlan(plan: SitePlan, existing: Array<{ label?: string | null; slug?: string | null }>): SitePlan {
  const taken = new Set(existing.flatMap((e) => [slugFromLabel(e.label ?? ''), e.slug ?? '']).filter(Boolean))
  const seen = new Set<string>()
  const pages = (plan.pages ?? []).filter((pg) => {
    const s = slugFromLabel(pg.label)
    if (taken.has(s) || seen.has(s)) return false
    seen.add(s)
    return true
  }).slice(0, SITE_PLAN_MAX_PAGES)
  return { summary: plan.summary, pages }
}
