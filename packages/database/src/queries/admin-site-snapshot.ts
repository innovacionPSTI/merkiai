/**
 * HU-439 · Respaldo/restauración del sitio (snapshot) y respaldos por dominio
 * del panel admin. Cliente admin con RLS por tenant.
 */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/** Lee todas las tablas del snapshot del sitio (config, plantillas, navegación y contenido). */
export async function readSiteSnapshot(db: Db) {
  const [storeConfig, adminConfig, themes, navItems, pages, sections, sectionItems] = await Promise.all([
    db.from('store_config').select('*').eq('id', 1).maybeSingle(),
    t(db).from('admin_config').select('*').eq('id', 1).maybeSingle(),
    db.from('themes').select('*').order('id'),
    db.from('nav_items').select('*').order('order_index'),
    db.from('pages').select('*').order('order_index'),
    db.from('page_sections').select('*').order('order_index'),
    db.from('section_items').select('*').order('order_index'),
  ])
  return {
    store_config: storeConfig.data ?? null,
    admin_config: adminConfig.data ?? null,
    themes: themes.data ?? [],
    nav_items: navItems.data ?? [],
    pages: pages.data ?? [],
    page_sections: sections.data ?? [],
    section_items: sectionItems.data ?? [],
  }
}

/** Tablas restaurables y su clave de conflicto para el upsert. */
export const SNAPSHOT_TABLES = {
  store_config: 'tenant_id',
  admin_config: 'tenant_id',
  themes: 'id',
  nav_items: 'tenant_id,nav_key',
  pages: 'tenant_id,key',
  page_sections: 'tenant_id,section_key',
  section_items: 'id',
} as const
export type SnapshotTable = keyof typeof SNAPSHOT_TABLES

/** Upsert de filas de una tabla del snapshot (solo tablas permitidas). */
export async function upsertSnapshotRows(
  db: Db,
  table: SnapshotTable,
  rows: Record<string, unknown> | Record<string, unknown>[],
): Promise<{ error: PostgrestError | null }> {
  const onConflict = SNAPSHOT_TABLES[table]
  if (!onConflict) throw new Error(`[snapshot] tabla no permitida: ${table}`)
  const opts = table === 'nav_items' ? { onConflict, ignoreDuplicates: false } : { onConflict }
  const { error } = await t(db).from(table).upsert(rows, opts)
  return { error }
}

// ── respaldos por dominio ────────────────────────────────────────────────────

export async function listOrdersForBackup(db: Db) {
  const { data } = await db
    .from('orders')
    .select('order_number, created_at, status, payment_status, payment_method, customer_name, customer_email, customer_phone, shipping_addr, subtotal, shipping_cost, discount, total, coupon_code, tracking_number, carrier_name, items')
    .order('created_at', { ascending: false })
  return data ?? []
}

export async function listCustomersForBackup(db: Db) {
  const { data } = await db.from('customers').select('id, name, email, phone, created_at').order('created_at', { ascending: false })
  return data ?? []
}

// ── medios ───────────────────────────────────────────────────────────────────

/** Registra un archivo subido en la biblioteca de medios (mejor esfuerzo). */
export async function registerMediaAsset(
  row: { key: string; url: string; bucket: string; mime_type: string | null; size_bytes: number | null; alt_text: string | null; tenant_id: string },
  db: Db,
): Promise<void> {
  await db.from('media_assets').insert({ ...row, used_in: [] } as never).select().single()
}
