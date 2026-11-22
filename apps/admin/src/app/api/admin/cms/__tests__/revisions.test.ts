/**
 * @jest-environment node
 *
 * HU-127 · Historial de versiones: listar/restaurar (gated por rol) y registro
 * de revisión tras cada cambio del CMS sin romper el guardado.
 */
const user = { id: 'u1', email: 'editor@example.com', role: 'super_admin', tenantId: 't1', allowedSections: ['contenido'] }
jest.mock('@/lib/auth', () => ({ getAdminUser: jest.fn(async () => user) }))
jest.mock('@/lib/roles', () => ({ userCanAccess: jest.fn(() => true) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
const listPageRevisions = jest.fn(async () => [{ id: 2, pageKey: 'home' }])
const restorePageRevision = jest.fn(async () => ({ ok: true }))
const capturePageRevision = jest.fn(async () => null)
const logAudit = jest.fn(async () => undefined)
jest.mock('@merkiai/database', () => ({
  listPageRevisions: (...a: unknown[]) => listPageRevisions(...(a as [])),
  restorePageRevision: (...a: unknown[]) => restorePageRevision(...(a as [])),
  capturePageRevision: (...a: unknown[]) => capturePageRevision(...(a as [])),
  pageKeyOfSection: jest.fn(async () => 'home'),
  pageKeyOfItem: jest.fn(async () => 'home'),
  logAudit: (...a: unknown[]) => logAudit(...(a as [])),
  safeLog: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '../revisions/route'
import { recordPageRevision } from '@/lib/page-revisions'
import { userCanAccess } from '@/lib/roles'

const post = (body: object) => new NextRequest('http://localhost/api/admin/cms/revisions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(() => { jest.clearAllMocks(); (userCanAccess as jest.Mock).mockReturnValue(true) })

it('lista las revisiones de la página', async () => {
  const res = await GET(new NextRequest('http://localhost/api/admin/cms/revisions?page_key=home'))
  expect(res.status).toBe(200)
  expect((await res.json()).revisions).toHaveLength(1)
  expect(listPageRevisions).toHaveBeenCalledWith({}, 'home')
})

it('sin acceso a contenido → 401 y no restaura', async () => {
  (userCanAccess as jest.Mock).mockReturnValue(false)
  const res = await POST(post({ revision_id: 2 }))
  expect(res.status).toBe(401)
  expect(restorePageRevision).not.toHaveBeenCalled()
})

it('restaura con el autor y deja auditoría', async () => {
  const res = await POST(post({ revision_id: 2 }))
  expect(res.status).toBe(200)
  expect(restorePageRevision).toHaveBeenCalledWith({}, 't1', 2, 'editor@example.com')
  expect(logAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'cms.page.restore', entityId: 2 }))
})

it('revisión inexistente → 404', async () => {
  restorePageRevision.mockResolvedValueOnce({ ok: false, error: 'Revisión no encontrada' } as never)
  expect((await POST(post({ revision_id: 99 }))).status).toBe(404)
})

it('id inválido → 400', async () => {
  expect((await POST(post({ revision_id: 'x' }))).status).toBe(400)
})

it('registrar revisión resuelve la página de un ítem y no lanza si falla', async () => {
  await recordPageRevision({} as never, user, { itemId: 5 })
  expect(capturePageRevision).toHaveBeenCalledWith({}, 't1', 'home', { author: 'editor@example.com', reason: 'edit' })
  capturePageRevision.mockRejectedValueOnce(new Error('relation "content_revisions" does not exist'))
  await expect(recordPageRevision({} as never, user, { pageKey: 'home' })).resolves.toBeUndefined()
})
