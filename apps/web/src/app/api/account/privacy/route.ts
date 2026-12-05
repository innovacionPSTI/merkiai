/**
 * HU-151 · Derechos del titular desde "Mi cuenta → Configuración".
 *   GET  → descarga JSON con todos sus datos (portabilidad).
 *   POST { confirm: 'ELIMINAR' } → suprime/anonimiza sus datos personales,
 *        conserva pedidos y saldo (obligación legal), elimina su usuario de
 *        acceso y deja constancia en la auditoría de la tienda.
 * Solo el propio usuario autenticado; tenant resuelto por host.
 */
import { NextRequest, NextResponse } from 'next/server'
import { stackServerApp } from '@/stack'
import { ensureCustomer, exportCustomerData, eraseCustomerData, isEraseConfirmed, logAudit, safeLog } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'

export const dynamic = 'force-dynamic'

async function context() {
  const user = await stackServerApp.getUser()
  if (!user?.primaryEmail) return null
  const { tenantId } = await resolveTenant()
  const db = getMachineDb(tenantId)
  const { id: customerId } = await ensureCustomer({ stackUserId: user.id, email: user.primaryEmail, name: user.displayName, tenantId }, db)
  return { user, tenantId, db, customerId, email: user.primaryEmail }
}

export async function GET() {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const data = await exportCustomerData(ctx.db, ctx.customerId, ctx.email)
  await logAudit(ctx.db, { tenantId: ctx.tenantId, actorEmail: ctx.email, actorRole: 'cliente', action: 'privacy.export', entity: 'customer', entityId: ctx.customerId, summary: 'El cliente descargó sus datos' })
  const date = new Date().toISOString().slice(0, 10)
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="mis-datos-${date}.json"`,
      'Cache-Control': 'no-store',
    },
  })
}

export async function POST(req: NextRequest) {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await req.json().catch(() => ({}))
  if (!isEraseConfirmed(body.confirm)) return NextResponse.json({ error: 'Confirma escribiendo ELIMINAR' }, { status: 400 })

  const steps = await eraseCustomerData(ctx.db, ctx.customerId, ctx.email)
  const failed = steps.filter((s) => !s.ok)
  // Auditoría ANTES de borrar el acceso; sin datos personales en el resumen.
  await logAudit(ctx.db, {
    tenantId: ctx.tenantId, actorEmail: null, actorRole: 'cliente', action: 'privacy.erase', entity: 'customer', entityId: ctx.customerId,
    summary: 'El cliente solicitó la supresión de sus datos personales', metadata: { steps: steps.map((s) => `${s.step}:${s.ok ? 'ok' : 'error'}`) },
  })
  if (failed.length) safeLog('warn', 'privacy.erase', 'pasos con error en la supresión', { customerId: ctx.customerId, failed })

  // Elimina el usuario de acceso (Hexclave). Si falla, los datos ya están anonimizados.
  try {
    await (ctx.user as unknown as { delete?: () => Promise<void> }).delete?.()
  } catch (e) {
    safeLog('error', 'privacy.erase', 'no se pudo eliminar el usuario de acceso', { error: e instanceof Error ? e.message : String(e) })
  }
  return NextResponse.json({ ok: true, partial: failed.length > 0 })
}
