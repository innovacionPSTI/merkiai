/**
 * E14 · HU-133 · Respaldos programados y restauración (con HU-123 v2).
 *
 * Un respaldo es un JSON versionado (`kind: 'merkiai.backup'`) con el paquete del
 * sitio (HU-123: plantilla, configuración segura, menú, páginas, colecciones y
 * bloques) y los datos de negocio (HU-125: productos, pedidos y clientes). Se
 * guarda en el bucket privado `private` bajo `<tenant>/backups/` (e17/118: RLS por
 * carpeta de la tienda) y se registra en `site_backups` (e17/129).
 *
 * Restaurar aplica la parte del sitio con `importSite` (previsualización +
 * estrategia de colisión). Los datos de negocio viajan en el respaldo para
 * recuperación ante desastres y se reimportan con los cargadores CSV/JSON.
 *
 * Orquestador (HU-197): lee varios dominios a propósito.
 */
import type { Db } from '../client'
import { exportSite, type SitePackage } from './site-package'
import { listProductsForExport } from './admin-products'
import { listOrdersForBackup, listCustomersForBackup } from './admin-site-snapshot'
import { PRIVATE_BUCKET } from './portal'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export const BACKUP_KIND = 'merkiai.backup' as const
export const BACKUP_VERSION = 1
export type BackupSchedule = 'off' | 'daily' | 'weekly'
export const BACKUP_SCHEDULES: BackupSchedule[] = ['off', 'daily', 'weekly']

export interface BackupFile {
  kind: typeof BACKUP_KIND
  schema_version: number
  created_at: string
  site: SitePackage
  data: { products: unknown[]; orders: unknown[]; customers: unknown[] }
}

export interface SiteBackupRow {
  id: number
  created_at: string
  path: string
  size_bytes: number
  schema_version: number
  trigger: 'manual' | 'scheduled'
  created_by: string | null
  summary: Record<string, number>
}

export interface BackupSettings { schedule: BackupSchedule; retention: number }

/** Normaliza la configuración de respaldos (retención entre 1 y 60). PURA. */
export function normalizeBackupSettings(input: { schedule?: unknown; retention?: unknown }): BackupSettings {
  const schedule = BACKUP_SCHEDULES.includes(input.schedule as BackupSchedule) ? input.schedule as BackupSchedule : 'off'
  const n = Math.round(Number(input.retention))
  return { schedule, retention: Number.isFinite(n) ? Math.min(60, Math.max(1, n)) : 7 }
}

/**
 * ¿Toca un respaldo programado? Diario: si el último tiene más de 20 h; semanal:
 * más de 6 días y medio (holgura para que el barrido diario no se salte uno). PURA.
 */
export function isBackupDue(schedule: BackupSchedule, lastAt: string | null, now: Date): boolean {
  if (schedule === 'off') return false
  if (!lastAt) return true
  const age = now.getTime() - Date.parse(lastAt)
  if (!Number.isFinite(age)) return true
  return age >= (schedule === 'daily' ? 20 : 156) * 3_600_000
}

/** Respaldos que sobran según la retención (se conservan los `retention` más nuevos). PURA. */
export function backupsToPrune<T extends { created_at: string }>(rows: T[], retention: number): T[] {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  return sorted.slice(Math.max(1, retention))
}

/** Conteos para mostrar en la lista sin abrir el archivo. PURA. */
export function backupSummary(b: Pick<BackupFile, 'site' | 'data'>): Record<string, number> {
  return {
    pages: b.site.pages.length,
    collections: b.site.collections.length,
    products: b.data.products.length,
    orders: b.data.orders.length,
    customers: b.data.customers.length,
  }
}

/** Arma el respaldo completo de la tienda. */
export async function buildBackup(db: Db, tenantId: string): Promise<BackupFile> {
  const [site, products, orders, customers] = await Promise.all([
    exportSite(db, tenantId, { includeCollectionRecords: true }),
    listProductsForExport(db).then((r) => r.data ?? []).catch(() => []),
    listOrdersForBackup(db).catch(() => []),
    listCustomersForBackup(db).catch(() => []),
  ])
  return {
    kind: BACKUP_KIND,
    schema_version: BACKUP_VERSION,
    created_at: new Date().toISOString(),
    site,
    data: { products: products ?? [], orders: orders ?? [], customers: customers ?? [] },
  }
}

export async function getBackupSettings(db: Db, tenantId: string): Promise<BackupSettings> {
  const { data } = await t(db).from('store_config').select('backup_schedule, backup_retention').eq('tenant_id', tenantId).maybeSingle()
  return normalizeBackupSettings({ schedule: data?.backup_schedule, retention: data?.backup_retention ?? 7 })
}

export async function setBackupSettings(db: Db, tenantId: string, input: { schedule?: unknown; retention?: unknown }): Promise<BackupSettings> {
  const s = normalizeBackupSettings(input)
  const { error } = await t(db).from('store_config').update({ backup_schedule: s.schedule, backup_retention: s.retention }).eq('tenant_id', tenantId)
  if (error) throw new Error('No se pudo guardar la configuración de respaldos.')
  return s
}

export async function listBackups(db: Db, tenantId: string): Promise<SiteBackupRow[]> {
  const { data, error } = await t(db).from('site_backups').select('id, created_at, path, size_bytes, schema_version, trigger, created_by, summary')
    .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(100)
  return error ? [] : (data ?? []) as SiteBackupRow[]
}

export async function getBackup(db: Db, tenantId: string, id: number): Promise<SiteBackupRow | null> {
  if (!Number.isInteger(id) || id <= 0) return null
  const { data } = await t(db).from('site_backups').select('id, created_at, path, size_bytes, schema_version, trigger, created_by, summary').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return (data as SiteBackupRow | null) ?? null
}

/**
 * Crea un respaldo: lo sube al bucket privado, lo registra y aplica la retención
 * (borra archivo y registro de los que sobran). Devuelve el registro creado.
 */
export async function createBackup(db: Db, tenantId: string, opts: { trigger?: 'manual' | 'scheduled'; createdBy?: string | null; retention?: number } = {}): Promise<SiteBackupRow> {
  const backup = await buildBackup(db, tenantId)
  const body = new TextEncoder().encode(JSON.stringify(backup))
  const stamp = backup.created_at.replace(/[:.]/g, '-')
  const path = `${tenantId}/backups/${stamp}-${Math.random().toString(36).slice(2, 8)}.json`
  const { error: upErr } = await t(db).storage.from(PRIVATE_BUCKET).upload(path, body, { contentType: 'application/json', upsert: false })
  if (upErr) throw new Error('No se pudo guardar el archivo del respaldo.')
  const { data, error } = await t(db).from('site_backups').insert({
    tenant_id: tenantId, path, size_bytes: body.byteLength, schema_version: BACKUP_VERSION,
    trigger: opts.trigger ?? 'manual', created_by: opts.createdBy ?? null, summary: backupSummary(backup),
  }).select('id, created_at, path, size_bytes, schema_version, trigger, created_by, summary').single()
  if (error) {
    await t(db).storage.from(PRIVATE_BUCKET).remove([path]).catch(() => undefined)
    throw new Error('No se pudo registrar el respaldo.')
  }
  const retention = opts.retention ?? (await getBackupSettings(db, tenantId)).retention
  await pruneBackups(db, tenantId, retention).catch(() => undefined)
  return data as SiteBackupRow
}

/** Borra los respaldos que exceden la retención. Devuelve cuántos borró. */
export async function pruneBackups(db: Db, tenantId: string, retention: number): Promise<number> {
  const extra = backupsToPrune(await listBackups(db, tenantId), retention)
  for (const b of extra) await deleteBackup(db, tenantId, b.id)
  return extra.length
}

export async function deleteBackup(db: Db, tenantId: string, id: number): Promise<boolean> {
  const b = await getBackup(db, tenantId, id)
  if (!b) return false
  await t(db).storage.from(PRIVATE_BUCKET).remove([b.path]).catch(() => undefined)
  const { error } = await t(db).from('site_backups').delete().eq('tenant_id', tenantId).eq('id', id)
  return !error
}

/** Lee el contenido de un respaldo guardado (para restaurar). */
export async function readBackupFile(db: Db, tenantId: string, id: number): Promise<unknown> {
  const b = await getBackup(db, tenantId, id)
  if (!b) throw new Error('Respaldo no encontrado.')
  const { data, error } = await t(db).storage.from(PRIVATE_BUCKET).download(b.path)
  if (error || !data) throw new Error('No se pudo leer el archivo del respaldo.')
  return JSON.parse(await (data as Blob).text())
}

/** URL firmada de corta vida para descargar el respaldo. */
export async function signBackupUrl(db: Db, tenantId: string, id: number, seconds = 60): Promise<string | null> {
  const b = await getBackup(db, tenantId, id)
  if (!b) return null
  const name = `respaldo-${b.created_at.slice(0, 10)}.json`
  const { data, error } = await t(db).storage.from(PRIVATE_BUCKET).createSignedUrl(b.path, seconds, { download: name })
  return error || !data?.signedUrl ? null : String(data.signedUrl)
}

/**
 * Tiendas con respaldo programado vencido (cliente de servicio en la BD compartida).
 * Sin la migración e17/129 devuelve [].
 */
export async function listTenantsDueForBackup(db: Db, now: Date = new Date()): Promise<Array<{ tenantId: string; retention: number }>> {
  const { data: cfg, error } = await t(db).from('store_config').select('tenant_id, backup_schedule, backup_retention').neq('backup_schedule', 'off')
  if (error || !cfg?.length) return []
  const out: Array<{ tenantId: string; retention: number }> = []
  for (const c of cfg as Array<{ tenant_id: string; backup_schedule: BackupSchedule; backup_retention: number }>) {
    const { data: last } = await t(db).from('site_backups').select('created_at').eq('tenant_id', c.tenant_id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (isBackupDue(c.backup_schedule, last?.created_at ?? null, now)) out.push({ tenantId: c.tenant_id, retention: normalizeBackupSettings({ retention: c.backup_retention }).retention })
  }
  return out
}
