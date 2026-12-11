/**
 * GET /archivos/<id> — E23 · HU-343 · descarga de un archivo privado de la intranet.
 * Valida sesión, membresía o grupo (misma regla que las páginas) y redirige a una
 * URL firmada de 60 s del bucket privado. Si el archivo no existe o no hay acceso
 * responde lo mismo (404) para no revelar qué archivos existen.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getPrivateFile, canViewPage, hasActiveMembership, viewerGroupIds, signPrivateFileUrl } from '@merkiai/database'
import { stackServerApp } from '@/stack'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' }
const notFound = () => new NextResponse('Archivo no disponible', { status: 404, headers: { ...NO_STORE, 'content-type': 'text/plain; charset=utf-8' } })

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await getStoreContext().catch(() => null)
  if (!ctx) return notFound()
  const db = getMachineDb(ctx.tenantId)
  const file = await getPrivateFile(db, ctx.tenantId, id).catch(() => null)
  if (!file) return notFound()
  const user = await stackServerApp.getUser().catch(() => null)
  const email = user?.primaryEmail ?? null
  if (!email) {
    const login = new URL(`/login?returnTo=${encodeURIComponent(`/archivos/${id}`)}`, req.url)
    return NextResponse.redirect(login, { status: 303, headers: NO_STORE })
  }
  const gate = canViewPage(file.access, {
    signedIn: true,
    activeMember: file.access === 'members' ? await hasActiveMembership(db, email) : false,
    groupIds: file.access === 'groups' ? await viewerGroupIds(db, ctx.tenantId, email) : [],
  }, file.access_groups)
  if (!gate.ok) return notFound()
  const url = await signPrivateFileUrl(db, file).catch(() => null)
  if (!url) return notFound()
  return NextResponse.redirect(url, { status: 303, headers: NO_STORE })
}
