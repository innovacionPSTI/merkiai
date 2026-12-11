/** E23 · HU-341 · alcance del editor de sub-portal y publicación con aprobación. */
const mockPage = jest.fn()
const mockSp = jest.fn()
jest.mock('@/lib/api-response', () => ({ NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../packages/database/src/queries/subportals')
  return {
    canPublishDirectly: real.canPublishDirectly,
    subportalScopeFor: async () => null,
    pageSubportal: (...a: unknown[]) => mockPage(...a),
    getSubportal: (...a: unknown[]) => mockSp(...a),
  }
})
import { guardPage, guardPublish } from '../subportal-scope'

const user = { email: 'e@x.co', role: 'gestor_tienda', tenantId: 't1' }
const db = {} as never

beforeEach(() => { mockPage.mockReset(); mockSp.mockReset() })

it('el administrador (alcance null) no tiene restricciones', async () => {
  expect(await guardPage(db, user, null, 'home')).toBeNull()
  expect(await guardPublish(db, user, null, 'ing')).toBeNull()
})

it('el editor solo toca páginas de su sub-portal y solo crea en él', async () => {
  mockPage.mockResolvedValueOnce({ exists: true, subportalKey: 'ing', enabled: false })
  expect(await guardPage(db, user, ['ing'], 'ing--admisiones')).toBeNull()
  mockPage.mockResolvedValueOnce({ exists: true, subportalKey: null, enabled: true })
  expect(await guardPage(db, user, ['ing'], 'home')).toMatchObject({ status: 403 })
  mockPage.mockResolvedValueOnce({ exists: true, subportalKey: 'salud', enabled: false })
  expect(await guardPage(db, user, ['ing'], 'salud--x')).toMatchObject({ status: 403 })
  expect(await guardPage(db, user, ['ing'], null, 'ing')).toBeNull()
  expect(await guardPage(db, user, ['ing'], null, null)).toMatchObject({ status: 403 })
})

it('publicar en modo aprobación devuelve approval_required; en directo, se permite', async () => {
  mockSp.mockResolvedValueOnce({ publish_mode: 'approval' })
  const r = await guardPublish(db, user, ['ing'], 'ing') as unknown as { body: { code: string } }
  expect(r.body.code).toBe('approval_required')
  mockSp.mockResolvedValueOnce({ publish_mode: 'direct' })
  expect(await guardPublish(db, user, ['ing'], 'ing')).toBeNull()
})
