/** E25 · HU-486 · Configuración de la caja: GET · PUT (parcial; se normaliza y acota) */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getPosSettings, savePosSettings, logAudit } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePos()
  if ('error' in g) return g.error
  return NextResponse.json({ settings: await getPosSettings(g.db, g.user.tenantId) })
}

export async function PUT(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  try {
    const settings = await savePosSettings(g.db, g.user.tenantId, body)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.settings', entity: 'pos_settings', entityId: g.user.tenantId, summary: 'Configuración del punto de venta actualizada', metadata: settings as unknown as Record<string, unknown> })
    return NextResponse.json({ settings })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}
