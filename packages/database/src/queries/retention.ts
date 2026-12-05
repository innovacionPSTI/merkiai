/**
 * E14 · HU-185 AC-3 · Retención de datos operativos.
 *
 * Barrido diario que borra lo que ya no debe conservarse, por tabla y antigüedad:
 *  - audit_log            ≥ 365 días (PCI DSS 10.7: un año, 3 meses a mano) — default 400.
 *  - email_log            default 180 días (trazabilidad de envíos; contiene correos).
 *  - abandoned_carts      cerrados (recuperado/baja/vencido) con más de 90 días.
 *  - stock_notifications  ya avisadas con más de 180 días.
 *  - web_vitals           30 días.
 *  - rate_limit_counters  ventanas sin uso hace más de 2 días.
 *  - ai_events            180 días (HU-477).
 *  - behavior_events      365 días (HU-136).
 *  - webhook_deliveries   30 días (HU-165).
 * Configurable por ambiente con `RETENTION_AUDIT_DAYS` (mín. 365) y
 * `RETENTION_EMAIL_DAYS` (mín. 30). Tolerante: una tabla ausente no frena las demás.
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface RetentionRule {
  table: string
  /** Columna de fecha a comparar. */
  column: string
  days: number
  /** Filtro adicional: solo filas en estos estados / con columna no nula. */
  statusIn?: { column: string; values: string[] }
  notNull?: string
}

const AUDIT_MIN = 365
const EMAIL_MIN = 30

function intEnv(v: string | undefined, fallback: number, min: number): number {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n > 0 ? Math.max(min, n) : fallback
}

/** Política efectiva (con overrides de entorno acotados por mínimos legales). PURO. */
export function retentionPolicy(env: Record<string, string | undefined> = process.env): RetentionRule[] {
  return [
    { table: 'audit_log', column: 'created_at', days: intEnv(env.RETENTION_AUDIT_DAYS, 400, AUDIT_MIN) },
    { table: 'email_log', column: 'created_at', days: intEnv(env.RETENTION_EMAIL_DAYS, 180, EMAIL_MIN) },
    { table: 'abandoned_carts', column: 'updated_at', days: 90, statusIn: { column: 'status', values: ['recovered', 'opted_out', 'expired'] } },
    { table: 'stock_notifications', column: 'notified_at', days: 180, notNull: 'notified_at' },
    { table: 'web_vitals', column: 'created_at', days: 30 },
    { table: 'rate_limit_counters', column: 'updated_at', days: 2 },
    // HU-477 AC-5 · registro de IA (sin texto ni datos personales).
    { table: 'ai_events', column: 'created_at', days: 180 },
    // HU-136 AC-2 · eventos de comportamiento (con consentimiento).
    { table: 'behavior_events', column: 'created_at', days: 365 },
    // HU-165 · registro de entregas de webhooks.
    { table: 'webhook_deliveries', column: 'created_at', days: 30 },
  ]
}

/** Fecha de corte de una regla. PURO. */
export function retentionCutoff(rule: Pick<RetentionRule, 'days'>, now = new Date()): string {
  return new Date(now.getTime() - rule.days * 86_400_000).toISOString()
}

export interface RetentionResult { table: string; deleted: number; error?: string }

/**
 * Aplica la política sobre `db`. Con un cliente de tenant (RLS) borra solo lo de
 * esa tienda; con el de servicio, lo de toda la base compartida.
 */
export async function purgeExpiredData(db: Db, opts: { now?: Date; policy?: RetentionRule[] } = {}): Promise<RetentionResult[]> {
  const now = opts.now ?? new Date()
  const out: RetentionResult[] = []
  for (const rule of opts.policy ?? retentionPolicy()) {
    try {
      let q = t(db).from(rule.table).delete({ count: 'exact' }).lt(rule.column, retentionCutoff(rule, now))
      if (rule.statusIn) q = q.in(rule.statusIn.column, rule.statusIn.values)
      if (rule.notNull) q = q.not(rule.notNull, 'is', null)
      const { error, count } = await q
      out.push(error ? { table: rule.table, deleted: 0, error: error.message } : { table: rule.table, deleted: count ?? 0 })
    } catch (e) {
      out.push({ table: rule.table, deleted: 0, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}
