/**
 * E25 · Acciones sobre una caja.
 *   POST { action: 'pairing_code' } → { code, expiresAt } (se muestra una vez)
 *   POST { action: 'revoke' }       → revoca (la caja borra sus datos al contactar)
 *   POST { action: 'unpair', force? } → HU-493 · «Sin emparejar»: conserva nombre, sede y
 *                                      numeración; 409 si hay turno abierto o pendientes
 *   POST { action: 'approve' }      → HU-494 · aprueba una caja pendiente de aprobación
 *   PATCH { peripherals }           → configuración de periféricos (HU-425)
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { issuePairingCode, revokePosDevice, unpairPosDevice, approvePosDevice, setPosDevicePeripherals, normalizePeripherals, logAudit } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

const idOf = async (p: Promise<{ id: string }>) => { const n = Number((await p).id); return Number.isInteger(n) && n > 0 ? n : null }

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const id = await idOf(params)
  const body = (await req.json().catch(() => ({}))) as { action?: unknown }
  if (!id) return NextResponse.json({ error: 'Caja inválida' }, { status: 400 })
  try {
    if (body.action === 'pairing_code') {
      const r = await issuePairingCode(g.db, g.user.tenantId, id)
      await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.pairing_code', entity: 'pos_device', entityId: id, summary: 'Código de emparejamiento emitido' })
      return NextResponse.json(r)
    }
    if (body.action === 'revoke') {
      await revokePosDevice(g.db, g.user.tenantId, id)
      await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.device_revoke', entity: 'pos_device', entityId: id, summary: 'Caja revocada' })
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'approve') {
      await approvePosDevice(g.db, g.user.tenantId, id)
      await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.device_approve', entity: 'pos_device', entityId: id, summary: 'Caja aprobada' })
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'unpair') {
      const force = (body as { force?: unknown }).force === true
      const r = await unpairPosDevice(g.db, g.user.tenantId, id, { force })
      if (!r.ok) return NextResponse.json({ error: r.message, blocked: r.blocked }, { status: 409 })
      await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.device_unpair', entity: 'pos_device', entityId: id, summary: force ? 'Caja desemparejada desde el panel (forzado)' : 'Caja desemparejada desde el panel', metadata: { force } })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 })
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const id = await idOf(params)
  const body = (await req.json().catch(() => ({}))) as { peripherals?: Record<string, unknown> }
  if (!id || !body.peripherals) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  const p = normalizePeripherals(body.peripherals)
  await setPosDevicePeripherals(g.db, g.user.tenantId, id, p)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.peripherals', entity: 'pos_device', entityId: id, summary: 'Periféricos actualizados', metadata: p as Record<string, unknown> })
  return NextResponse.json({ peripherals: p })
}
