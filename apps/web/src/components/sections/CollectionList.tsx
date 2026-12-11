/**
 * CollectionList (HU-355) — bloque CMS de listado dinámico de una colección.
 *
 * Server component async: lee su configuración (colección, orden, filtro, límite,
 * presentación) de los settings del bloque y fetchea por RLS de tenant los
 * registros PUBLICADOS. Enlaza a cada registro en `/[colección]/[slug]` (HU-354).
 * Estilos solo con tokens de tema. Genérico: noticias, eventos, cursos, personas…
 */
import Link from 'next/link'
import {
  resolveBlockFields, resolveCollectionList, listCollectionItems,
  type SectionLike, type Collection, type CollectionItem,
} from '@merkiai/database'
import { parseFacetKeys, buildFacets, type CollectionViewItem } from '@merkiai/database/blocks'
import { getRequestCatalogDb } from '@/lib/tenant-db'
import CollectionBrowser from './CollectionBrowser'

function pickImage(collection: Collection, it: CollectionItem): string | null {
  const f = collection.fields.find((x) => x.type === 'image' && typeof it.data?.[x.key] === 'string' && it.data[x.key])
  return f ? String(it.data[f.key]) : null
}
function pickExcerpt(collection: Collection, it: CollectionItem): string | null {
  const f = collection.fields.find((x) => ['textarea', 'richtext', 'text'].includes(x.type) && typeof it.data?.[x.key] === 'string' && (it.data[x.key] as string).trim())
  return f ? String(it.data[f.key]).slice(0, 140) : null
}

export default async function CollectionList({
  section, template,
}: {
  section?: SectionLike | null
  template?: string
}) {
  const f = resolveBlockFields('collection_list', section, template)
  const collectionKey = (f.collection_key as string)?.trim()
  if (!collectionKey) return null

  const db = await getRequestCatalogDb().catch(() => null)
  if (!db) return null

  // HU-340 · calendario y filtros para el visitante: se resuelve un conjunto amplio
  // (el calendario navega por meses) y se filtra en el cliente.
  const facetKeys = parseFacetKeys(f.facets)
  const isCalendar = f.layout === 'calendar'
  const browse = isCalendar || facetKeys.length > 0
  const { collection, items } = await resolveCollectionList(db, {
    collectionKey,
    limit: browse ? 500 : Number(f.limit) || 6,
    orderBy: (f.order_by as 'recent' | 'oldest' | 'title' | 'manual' | 'date_asc' | 'date_desc') ?? 'recent',
    filterField: (f.filter_field as string) ?? null,
    filterValue: (f.filter_value as string) ?? null,
    dateField: (f.date_field as string) ?? null,
    onlyUpcoming: !isCalendar && f.only_upcoming === true,
  }).catch(() => ({ collection: null, items: [] }))

  if (!collection || items.length === 0) return null
  const title = (f.title as string) || collection.label

  if (browse) {
    const dateKey = (f.date_field as string)?.trim() || collection.fields.find((x) => x.type === 'date')?.key || ''
    const endKey = (f.end_date_field as string)?.trim() || ''
    const asDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)
    const view: CollectionViewItem[] = items.map((it) => ({
      id: it.id, slug: it.slug, title: it.title, image: pickImage(collection, it), excerpt: pickExcerpt(collection, it),
      date: dateKey ? asDate(it.data?.[dateKey]) : null, endDate: endKey ? asDate(it.data?.[endKey]) : null,
      values: Object.fromEntries(facetKeys.map((k) => [k, it.data?.[k] == null ? '' : String(it.data[k])])),
    }))
    // Etiquetas de las relaciones (p. ej. dependencia): título del registro relacionado.
    const relationLabels: Record<string, Record<string, string>> = {}
    for (const key of facetKeys) {
      const field = collection.fields.find((x) => x.key === key && x.type === 'relation' && x.relationTo)
      if (!field) continue
      const rel = await listCollectionItems(db, { collectionKey: field.relationTo!, onlyPublished: true }).catch(() => [])
      relationLabels[key] = Object.fromEntries(rel.flatMap((r) => [[r.slug, r.title ?? r.slug], [String(r.id), r.title ?? r.slug]]))
    }
    const layout = isCalendar ? 'calendar' : f.layout === 'list' ? 'list' : 'grid'
    return <CollectionBrowser title={title} collectionKey={collectionKey} items={view} facets={buildFacets(collection.fields, view, facetKeys, relationLabels)} layout={layout} />
  }
  const isList = f.layout === 'list'

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
      <h2 className="font-display text-brand-primary text-section mb-6">{title}</h2>
      <div className={isList ? 'space-y-4' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6'}>
        {items.map((it) => {
          const img = pickImage(collection, it)
          const excerpt = pickExcerpt(collection, it)
          return (
            <Link
              key={it.id}
              href={`/${collectionKey}/${it.slug}`}
              className={`group bg-white rounded-2xl overflow-hidden shadow-card hover:shadow-card-hover transition-shadow ${isList ? 'flex gap-4 items-center' : ''}`}
            >
              {img && (
                <div className={isList ? 'w-32 h-24 shrink-0 bg-brand-cream overflow-hidden' : 'h-44 bg-brand-cream overflow-hidden'}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img} alt={it.title ?? ''} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                </div>
              )}
              <div className="p-4">
                <p className="font-display text-brand-primary text-lg leading-tight">{it.title ?? it.slug}</p>
                {excerpt && <p className="font-brand text-sm text-brand-text/70 mt-1 line-clamp-2">{excerpt}</p>}
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
