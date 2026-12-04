/**
 * POST /api/behavior/merge — HU-136 AC-3 · al iniciar sesión, los eventos
 * anónimos de esta sesión (`mk_sid`) pasan a la cuenta del cliente. 204 siempre.
 */
import { NextRequest } from 'next/server'
import { ensureCustomer, isValidSessionId, mergeSessionEvents } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { resolveTenant } from '@/lib/tenant-context'
import { stackServerApp } from '@/stack'
import { parseConsent, allows } from '@/lib/consent'

export async function POST(req: NextRequest) {
  try {
    if (!allows(parseConsent(req.cookies.get('mk_consent')?.value), 'analytics')) return new Response(null, { status: 204 })
    const sid = req.cookies.get('mk_sid')?.value
    if (!isValidSessionId(sid)) return new Response(null, { status: 204 })
    const user = await stackServerApp.getUser()
    if (!user?.primaryEmail) return new Response(null, { status: 204 })
    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)
    const customer = await ensureCustomer({ stackUserId: user.id, email: user.primaryEmail, name: user.displayName, tenantId }, db)
    await mergeSessionEvents(db, tenantId, sid, customer.id)
  } catch { /* best-effort */ }
  return new Response(null, { status: 204 })
}
