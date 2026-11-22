/**
 * E19 · HU-296 · Campañas VIP recurrentes y plantillas de campaña.
 *
 * Recurrencia materializada: cada ocurrencia es una campaña real de la serie
 * (`series_id` = primera campaña), con la ventana desplazada N periodos y el
 * mismo alcance. Se generan por adelantado hasta un horizonte (13 meses, máx.
 * 12 por delante) y la serie se "rellena" cada vez que se abre el panel VIP, sin
 * depender de un cron. Cancelar la serie cancela las ocurrencias futuras.
 *
 * Plantillas: guardan segmento, oferta, cupo, duración, alcance y recurrencia
 * para crear campañas nuevas eligiendo solo la fecha de inicio.
 */
import type { Db } from '../client'
import { createCampaign, getCampaign, validateCampaign, type CampaignInput } from './vip-campaigns'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type Recurrence = 'none' | 'weekly' | 'monthly' | 'yearly'
export const RECURRENCES: Recurrence[] = ['none', 'weekly', 'monthly', 'yearly']
export const SERIES_HORIZON_DAYS = 396 // ~13 meses
export const SERIES_MAX_AHEAD = 12

export function isRecurrence(v: unknown): v is Recurrence {
  return typeof v === 'string' && (RECURRENCES as string[]).includes(v)
}

// ── Puras ─────────────────────────────────────────────────────────────────────

/**
 * Desplaza una fecha N periodos (UTC). Mensual/anual conservan el día y, si el
 * mes destino es más corto, usan su último día (31-ene + 1 mes → 28/29-feb). PURO.
 */
export function addPeriods(iso: string, rec: Recurrence, n: number): string {
  const d = new Date(iso)
  if (rec === 'none' || n === 0) return d.toISOString()
  if (rec === 'weekly') return new Date(d.getTime() + n * 7 * 86_400_000).toISOString()
  const months = rec === 'monthly' ? n : n * 12
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + months, day = d.getUTCDate()
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(day, lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds())).toISOString()
}

export interface Occurrence { index: number; starts_at: string; ends_at: string }

/**
 * Ocurrencias que faltan por crear en una serie. PURO.
 * Crea los índices 1..N cuyo inicio cae antes de `until` y del horizonte, que no
 * existan ya, y como mucho `maxAhead` ocurrencias futuras (contando las existentes).
 */
export function planOccurrences(
  base: { starts_at: string; ends_at: string },
  rec: Recurrence,
  opts: { now: Date; until?: string | null; existing: number[]; horizonDays?: number; maxAhead?: number },
): Occurrence[] {
  if (rec === 'none') return []
  const horizon = opts.now.getTime() + (opts.horizonDays ?? SERIES_HORIZON_DAYS) * 86_400_000
  const until = opts.until ? new Date(opts.until).getTime() : Infinity
  const maxAhead = opts.maxAhead ?? SERIES_MAX_AHEAD
  const existing = new Set(opts.existing)
  const duration = new Date(base.ends_at).getTime() - new Date(base.starts_at).getTime()
  const out: Occurrence[] = []
  let ahead = new Date(base.starts_at).getTime() > opts.now.getTime() ? 1 : 0 // la base cuenta si aún no empieza
  for (let i = 1; i <= 520; i++) {
    const start = addPeriods(base.starts_at, rec, i)
    const ts = new Date(start).getTime()
    if (ts > horizon || ts > until) break
    const future = ts > opts.now.getTime()
    if (future) ahead++
    if (ahead > maxAhead) break
    if (existing.has(i) || !future) continue // no se crean ocurrencias ya pasadas
    out.push({ index: i, starts_at: start, ends_at: new Date(ts + duration).toISOString() })
  }
  return out
}

export interface CampaignTemplatePayload {
  segment_id: number | null
  offer_percent: number | null
  quota: number | null
  duration_minutes: number
  product_ids: number[]
  category_ids: number[]
  recurrence: Recurrence
}

export interface CampaignTemplate { id: number; name: string; payload: CampaignTemplatePayload; created_at: string }

/** Campaña a partir de una plantilla y una fecha de inicio. PURO. */
export function templateToInput(name: string, p: CampaignTemplatePayload, startsAt: string): CampaignInput & { recurrence: Recurrence } {
  const s = new Date(startsAt).getTime()
  return {
    name, segment_id: p.segment_id ?? null,
    starts_at: new Date(s).toISOString(),
    ends_at: new Date(s + Math.max(1, p.duration_minutes) * 60_000).toISOString(),
    offer_percent: p.offer_percent ?? null, quota: p.quota ?? null,
    product_ids: p.product_ids ?? [], category_ids: p.category_ids ?? [],
    recurrence: isRecurrence(p.recurrence) ? p.recurrence : 'none',
  }
}

// ── Datos ─────────────────────────────────────────────────────────────────────

/** ¿Corrió la migración e17/88? */
export async function vipRecurrenceSupported(db: Db): Promise<boolean> {
  const { error } = await t(db).from('vip_campaign_templates').select('id').limit(1)
  return !error
}

/** Crea una campaña (recurrente o no) y genera sus próximas ocurrencias. */
export async function createCampaignWithRecurrence(
  input: CampaignInput & { recurrence?: Recurrence; recurrence_until?: string | null },
  db: Db, tenantId: string, now = new Date(),
): Promise<{ id: number; created: number }> {
  const rec = input.recurrence ?? 'none'
  const root = await createCampaign(input, db, tenantId)
  if (rec === 'none') return { id: root.id, created: 0 }
  const { error } = await t(db).from('vip_campaigns')
    .update({ series_id: root.id, recurrence: rec, recurrence_until: input.recurrence_until || null, occurrence_index: 0 })
    .eq('id', root.id)
  if (error) throw error
  const created = await topUpSeries(db, tenantId, root.id, now)
  return { id: root.id, created }
}

/** Genera las ocurrencias que falten de una serie. Devuelve cuántas creó. */
export async function topUpSeries(db: Db, tenantId: string, seriesId: number, now = new Date()): Promise<number> {
  const { data: rows } = await t(db).from('vip_campaigns')
    .select('id, name, segment_id, starts_at, ends_at, status, offer_percent, quota, recurrence, recurrence_until, occurrence_index')
    .eq('series_id', seriesId)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = (rows ?? []) as Array<Record<string, any>>
  const root = list.find((r) => r.occurrence_index === 0)
  if (!root || !isRecurrence(root.recurrence) || root.recurrence === 'none' || root.status === 'cancelled') return 0
  const plan = planOccurrences(root as { starts_at: string; ends_at: string }, root.recurrence, {
    now, until: root.recurrence_until, existing: list.map((r) => r.occurrence_index as number),
  })
  if (!plan.length) return 0
  const full = await getCampaign(root.id, db)
  const scope = full?.scope ?? []
  let created = 0
  for (const o of plan) {
    const { data, error } = await t(db).from('vip_campaigns').insert({
      tenant_id: tenantId, name: root.name, segment_id: root.segment_id, starts_at: o.starts_at, ends_at: o.ends_at,
      offer_percent: root.offer_percent, quota: root.quota, status: 'scheduled',
      series_id: seriesId, recurrence: root.recurrence, recurrence_until: root.recurrence_until, occurrence_index: o.index,
    }).select('id').single()
    if (error) { if (error.code === '23505') continue; throw error } // otra pestaña la creó
    if (scope.length) {
      await t(db).from('vip_campaign_scope').insert(scope.map((s) => ({ tenant_id: tenantId, campaign_id: data.id, product_id: s.product_id, category_id: s.category_id })))
    }
    created++
  }
  return created
}

/** Rellena todas las series activas del tenant (al abrir el panel VIP). Mejor esfuerzo. */
export async function topUpAllSeries(db: Db, tenantId: string, now = new Date()): Promise<number> {
  const { data, error } = await t(db).from('vip_campaigns').select('id')
    .eq('occurrence_index', 0).neq('recurrence', 'none').neq('status', 'cancelled')
  if (error) return 0
  let n = 0
  for (const r of (data ?? []) as Array<{ id: number }>) n += await topUpSeries(db, tenantId, r.id, now).catch(() => 0)
  return n
}

/** Detiene una serie: no genera más y cancela las ocurrencias que aún no empiezan. */
export async function cancelSeries(db: Db, seriesId: number, now = new Date()): Promise<number> {
  const iso = now.toISOString()
  await t(db).from('vip_campaigns').update({ recurrence_until: iso, updated_at: iso }).eq('id', seriesId)
  const { data } = await t(db).from('vip_campaigns').update({ status: 'cancelled', updated_at: iso })
    .eq('series_id', seriesId).gt('starts_at', iso).neq('status', 'cancelled').select('id')
  return Array.isArray(data) ? data.length : 0
}

export async function listCampaignTemplates(db: Db): Promise<CampaignTemplate[]> {
  const { data, error } = await t(db).from('vip_campaign_templates').select('id, name, payload, created_at').order('name')
  return error ? [] : ((data ?? []) as CampaignTemplate[])
}

/** Guarda una campaña existente como plantilla reutilizable. */
export async function saveCampaignAsTemplate(db: Db, tenantId: string, campaignId: number, name?: string): Promise<CampaignTemplate> {
  const c = await getCampaign(campaignId, db)
  if (!c) throw new Error('Campaña no encontrada')
  const { data: extra } = await t(db).from('vip_campaigns').select('recurrence').eq('id', campaignId).maybeSingle()
  const payload: CampaignTemplatePayload = {
    segment_id: c.segment_id, offer_percent: c.offer_percent, quota: c.quota,
    duration_minutes: Math.round((new Date(c.ends_at).getTime() - new Date(c.starts_at).getTime()) / 60_000),
    product_ids: (c.scope ?? []).filter((s) => s.product_id != null).map((s) => s.product_id as number),
    category_ids: (c.scope ?? []).filter((s) => s.category_id != null).map((s) => s.category_id as number),
    recurrence: isRecurrence(extra?.recurrence) ? extra.recurrence : 'none',
  }
  const { data, error } = await t(db).from('vip_campaign_templates')
    .insert({ tenant_id: tenantId, name: (name || c.name).trim().slice(0, 120), payload })
    .select('id, name, payload, created_at').single()
  if (error) throw error
  return data as CampaignTemplate
}

export async function deleteCampaignTemplate(db: Db, id: number): Promise<void> {
  const { error } = await t(db).from('vip_campaign_templates').delete().eq('id', id)
  if (error) throw error
}

/** Crea una campaña desde una plantilla (y su serie si la plantilla es recurrente). */
export async function createCampaignFromTemplate(
  db: Db, tenantId: string, templateId: number, startsAt: string, name?: string, now = new Date(),
): Promise<{ id: number; created: number }> {
  const { data: tpl } = await t(db).from('vip_campaign_templates').select('id, name, payload').eq('id', templateId).maybeSingle()
  if (!tpl) throw new Error('Plantilla no encontrada')
  const input = templateToInput(name || tpl.name, tpl.payload as CampaignTemplatePayload, startsAt)
  const v = validateCampaign(input)
  if (!v.ok) throw new Error(v.error)
  return createCampaignWithRecurrence(input, db, tenantId, now)
}
