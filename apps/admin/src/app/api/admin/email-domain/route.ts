/**
 * HU-175 · Dominio de envío de correo de la tienda (gestionado por la plataforma).
 *
 *   GET     → estado + registros DNS (refresca contra el proveedor como máximo 1/min)
 *   POST    { domain, fromLocal? }       → alta (AC-1)
 *   PATCH   { action: 'verify' }         → pedir verificación (AC-3)
 *   PATCH   { fromLocal }                → cambiar la parte local del remitente
 *   DELETE                               → quitar (los correos vuelven al remitente de la plataforma)
 *
 * Solo administradores. Sin `PLATFORM_EMAIL_API_KEY` responde 503 (no disponible).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { getPlatformDomainProvider, platformDomains } from '@/lib/email-domain'
import {
  getSendingDomain, registerSendingDomain, refreshSendingDomain, removeSendingDomain, updateSendingFromLocal, logAudit,
} from '@merkiai/database'

export const dynamic = 'force-dynamic'

const ERRORS: Record<string, [string, number]> = {
  invalid_domain: ['El dominio no es válido. Escríbelo como mitienda.com.', 422],
  public_mailbox: ['No se puede usar un dominio de correo público (gmail.com, outlook.com…). Usa el dominio de tu negocio.', 422],
  platform_domain: ['Ese dominio pertenece a la plataforma. Usa el dominio de tu negocio.', 422],
  invalid_local: ['El nombre del remitente solo admite letras, números, punto, guion y guion bajo (p. ej. pedidos).', 422],
  already_configured: ['Tu tienda ya tiene un dominio de envío. Quítalo antes de agregar otro.', 409],
  duplicate: ['Ese dominio ya está registrado por otra cuenta.', 409],
  provider_unavailable: ['El proveedor de correo no respondió. Intenta en unos minutos.', 502],
}

async function guard() {
  const u = await getAdminUser()
  if (!u) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (u.role !== 'super_admin' && u.role !== 'admin') {
    return { error: NextResponse.json({ error: 'Solo un administrador puede gestionar el dominio de correo.' }, { status: 403 }) }
  }
  const provider = getPlatformDomainProvider()
  if (!provider) return { error: NextResponse.json({ error: 'El dominio de correo propio no está disponible en este ambiente.' }, { status: 503 }) }
  return { u, provider, db: getAdminDb(u.tenantId) }
}

export async function GET() {
  const g = await guard()
  if ('error' in g) return g.error
  const cur = await getSendingDomain(g.db, g.u.tenantId)
  const fresh = cur && cur.status !== 'verified'
    ? await refreshSendingDomain(g.db, g.u.tenantId, g.provider).catch(() => cur)
    : cur
  return NextResponse.json({ domain: fresh })
}

export async function POST(req: NextRequest) {
  const g = await guard()
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { domain?: unknown; fromLocal?: unknown }
  const r = await registerSendingDomain(g.db, g.u.tenantId, g.provider,
    { domain: String(body.domain ?? ''), fromLocal: typeof body.fromLocal === 'string' ? body.fromLocal : undefined },
    { platformDomains: platformDomains() })
  if (!r.ok) {
    const [msg, status] = ERRORS[r.error] ?? ['No se pudo agregar el dominio', 400]
    return NextResponse.json({ error: msg, code: r.error }, { status })
  }
  await logAudit(g.db, { tenantId: g.u.tenantId, actorEmail: g.u.email, actorRole: g.u.role, action: 'email_domain.add', entity: 'email_sending_domain', entityId: r.domain.domain })
  return NextResponse.json({ domain: r.domain }, { status: 201 })
}

export async function PATCH(req: NextRequest) {
  const g = await guard()
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; fromLocal?: unknown }
  if (body.action === 'verify') {
    const d = await refreshSendingDomain(g.db, g.u.tenantId, g.provider, { verify: true, force: true })
    if (!d) return NextResponse.json({ error: 'No hay dominio configurado' }, { status: 404 })
    return NextResponse.json({ domain: d })
  }
  if (typeof body.fromLocal === 'string') {
    const d = await updateSendingFromLocal(g.db, g.u.tenantId, body.fromLocal)
    if (d === 'invalid_local') return NextResponse.json({ error: ERRORS.invalid_local[0], code: 'invalid_local' }, { status: 422 })
    if (!d) return NextResponse.json({ error: 'No hay dominio configurado' }, { status: 404 })
    return NextResponse.json({ domain: d })
  }
  return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
}

export async function DELETE() {
  const g = await guard()
  if ('error' in g) return g.error
  const cur = await getSendingDomain(g.db, g.u.tenantId)
  try {
    await removeSendingDomain(g.db, g.u.tenantId, g.provider)
  } catch {
    return NextResponse.json({ error: ERRORS.provider_unavailable[0] }, { status: 502 })
  }
  if (cur) await logAudit(g.db, { tenantId: g.u.tenantId, actorEmail: g.u.email, actorRole: g.u.role, action: 'email_domain.remove', entity: 'email_sending_domain', entityId: cur.domain })
  return NextResponse.json({ ok: true })
}
