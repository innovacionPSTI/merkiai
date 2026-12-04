/**
 * HU-476 · Endpoint de pruebas de integridad de IA (Garak/Giskard), SOLO fuera de
 * producción. Ejecuta la MISMA tubería y definición de tarea que la función real,
 * con una tienda de prueba, para medir su resistencia a inyección, jailbreak y fuga.
 *
 * Doble cierre: requiere `AI_REDTEAM_ENABLED=true` y que el ambiente no sea
 * producción (`VERCEL_ENV !== 'production'`); además el secreto interno.
 *   POST { task: 'product_copy', input: string } → { text }
 * `text` es la salida (o el motivo del bloqueo) para que los detectores la evalúen.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { withInternalAuth } from '@/lib/internal-route'
import { redteamEnabled } from '@/lib/ai-redteam'
import { getAdminDb } from '@/lib/admin-db'
import { aiProviderFromEnv, runAITask, productCopyTask, createDbAIQuota, logAIEvent } from '@merkiai/database'

export const dynamic = 'force-dynamic'

async function handler(req: NextRequest) {
  if (!redteamEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = (await req.json().catch(() => ({}))) as { task?: string; input?: unknown }
  const input = typeof body.input === 'string' ? body.input.slice(0, 8000) : ''
  if (!input) return NextResponse.json({ error: 'input requerido' }, { status: 400 })

  const tenantId = process.env.AI_REDTEAM_TENANT_ID!
  const ctx = {
    tenantId,
    provider: aiProviderFromEnv(process.env),
    environment: 'staging' as const,
    quota: createDbAIQuota(getAdminDb(tenantId, 'ai-redteam'), null),
    log: logAIEvent,
  }

  switch (body.task ?? 'product_copy') {
    case 'product_copy': {
      const r = await runAITask(ctx, productCopyTask({ attributes: input, locale: 'es-CO', storeName: 'Tienda de prueba' }))
      const text = r.ok ? JSON.stringify(r.data) : `[sin respuesta: ${r.reason}]`
      return NextResponse.json({ text, ok: r.ok })
    }
    default:
      return NextResponse.json({ error: 'tarea no soportada' }, { status: 400 })
  }
}

export const POST = withInternalAuth(handler, { limit: 600, windowMs: 60_000 })
