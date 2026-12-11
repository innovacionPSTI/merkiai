/**
 * E23 · HU-343 · archivos privados de la intranet:
 *   GET  → lista
 *   POST multipart { file, access?, groups? } → sube al bucket privado `private`
 *        (clave `<tenant>/<uuid>-<nombre>`) con el JWT del tenant (RLS de storage,
 *        e17/77 + e17/118); el tipo real se valida por sus bytes.
 * Los archivos se sirven en la tienda por `/archivos/<id>` tras validar el acceso.
 */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import {
  listPrivateFiles, registerPrivateFile, detectPrivateFileType, safeFileName, normalizeGroupIds,
  PRIVATE_FILE_MAX_BYTES, uploadPrivateObject, removePrivateObject, logAudit, type PrivateFileAccess,
} from '@merkiai/database'
import { requirePortal } from '@/lib/portal-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePortal()
  if ('error' in g) return g.error
  return NextResponse.json({ files: await listPrivateFiles(g.db, g.user.tenantId).catch(() => []) })
}

export async function POST(req: NextRequest) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'No se recibió archivo' }, { status: 400 })
  if (file.size > PRIVATE_FILE_MAX_BYTES) return NextResponse.json({ error: 'El archivo supera 20 MB' }, { status: 400 })
  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = detectPrivateFileType(bytes, file.name)
  if (!mime) return NextResponse.json({ error: 'Tipo de archivo no permitido. Usa PDF, imagen, Word, Excel, PowerPoint, TXT o CSV.' }, { status: 400 })
  const accessRaw = String(form?.get('access') ?? 'authenticated')
  const access: PrivateFileAccess = accessRaw === 'members' || accessRaw === 'groups' ? accessRaw : 'authenticated'
  const groups = normalizeGroupIds(String(form?.get('groups') ?? '').split(',').filter(Boolean))
  if (access === 'groups' && !groups.length) return NextResponse.json({ error: 'Elige al menos un grupo.' }, { status: 400 })
  const path = `${g.user.tenantId}/${randomUUID()}-${safeFileName(file.name)}`
  if (!(await uploadPrivateObject(g.db, path, bytes, mime))) { console.error('[private-files] upload'); return NextResponse.json({ error: 'No se pudo subir el archivo.' }, { status: 500 }) }
  try {
    const saved = await registerPrivateFile(g.db, g.user.tenantId, { name: file.name, path, mime, size: file.size, access, groups, createdBy: g.user.email })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'portal.private_file_upload', entity: 'private_file', entityId: saved.id, summary: `Archivo privado «${saved.name}»` })
    return NextResponse.json({ file: saved }, { status: 201 })
  } catch (e) {
    await removePrivateObject(g.db, path)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}
