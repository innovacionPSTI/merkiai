/**
 * POST /api/pv { path } — E23 · HU-341 · suma una visita agregada por día, ruta y
 * sub-portal (sin datos personales). Respuesta vacía; nunca falla hacia el cliente.
 */
import { NextRequest, NextResponse } from 'next/server'
import { listSubportals, subportalForPath, recordPageView, checkRateLimit } from '@merkiai/database'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'

export const dynamic = 'force-dynamic'
const done = () => new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } })

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { path?: unknown }
  const raw = typeof b.path === 'string' ? b.path : ''
  // Solo rutas internas simples (sin consulta ni fragmento), con idioma ya incluido.
  const path = raw.split(/[?#]/)[0].slice(0, 300)
  if (!/^\/[\w\-/.~%]*$/.test(path)) return done()
  const ctx = await getStoreContext().catch(() => null)
  if (!ctx) return done()
  const db = getMachineDb(ctx.tenantId)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const rl = await checkRateLimit(db, { tenantId: ctx.tenantId, bucket: 'pv', ident: ip, windowSecs: 60, max: 120 }).catch(() => null)
  if (!rl?.allowed) return done()
  // Quita el prefijo de idioma (/en/…) para resolver el sub-portal.
  const bare = path.replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/|$)/i, '') || '/'
  const subportals = await listSubportals(ctx.db, { onlyEnabled: true }).catch(() => [])
  await recordPageView(db, path, subportalForPath(bare, subportals))
  return done()
}
