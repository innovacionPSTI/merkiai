/**
 * POST /api/vitals — HU-155 · recibe Core Web Vitals reales del navegador.
 * Responde 204 siempre (medir nunca debe generar errores visibles); valida y
 * normaliza cada muestra, máx. 10 por envío y 4 KB de cuerpo.
 */
import { NextRequest } from 'next/server'
import { recordWebVitals, sanitizeVital, type VitalSample } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { resolveTenant } from '@/lib/tenant-context'

const NO_CONTENT = () => new Response(null, { status: 204 })

export async function POST(req: NextRequest) {
  try {
    const text = await req.text()
    if (!text || text.length > 4096) return NO_CONTENT()
    const body = JSON.parse(text) as { samples?: unknown[] }
    const samples = (Array.isArray(body.samples) ? body.samples : []).slice(0, 10)
      .map(sanitizeVital).filter((s): s is VitalSample => s !== null)
    if (!samples.length) return NO_CONTENT()
    const { tenantId } = await resolveTenant()
    await recordWebVitals(getMachineDb(tenantId), tenantId, samples)
  } catch { /* tenant no resuelto, JSON inválido, BD caída: se descarta */ }
  return NO_CONTENT()
}
