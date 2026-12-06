/**
 * @jest-environment node
 *
 * HU-166 · panel de facturación: permisos, validación de datos fiscales y
 * numeración, proveedor simulado bloqueado en producción y auditoría.
 */
const mockGuard = jest.fn()
const mockSave = jest.fn()
const mockCreateRange = jest.fn()
const mockSetActive = jest.fn()
const mockCreateInst = jest.fn()
const mockAudit = jest.fn()
jest.mock('@/lib/integrations-guard', () => ({ requireIntegrations: () => mockGuard() }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../../../../packages/database/src/queries/einvoicing')
  const reg = jest.requireActual('../../../../../../../../packages/database/src/providers/registry')
  return {
    normalizeFiscalSettings: real.normalizeFiscalSettings, normalizeRangeInput: real.normalizeRangeInput,
    saveFiscalSettings: (...a: unknown[]) => mockSave(...a),
    createNumberingRange: (...a: unknown[]) => mockCreateRange(...a),
    getProviderDef: reg.getProviderDef,
    listInstances: async () => [],
    createInstance: (...a: unknown[]) => mockCreateInst(...a),
    setActiveInstance: (...a: unknown[]) => mockSetActive(...a),
    logAudit: (...a: unknown[]) => mockAudit(...a),
  }
})
import { NextRequest } from 'next/server'
import { PUT } from '../route'
import { POST as CREATE_RANGE } from '../ranges/route'
import { PUT as SET_PROVIDER } from '../provider/route'

const req = (url: string, method: string, b: unknown) => new NextRequest(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
const ok = { user: { tenantId: 't1', email: 'a@b.co', role: 'admin' }, db: {} }
const env = { ...process.env }

beforeEach(() => {
  process.env = { ...env }
  mockGuard.mockReset().mockResolvedValue(ok)
  for (const m of [mockSave, mockSetActive, mockAudit]) m.mockReset().mockResolvedValue(undefined)
  mockCreateRange.mockReset().mockImplementation(async (_db: unknown, _t: string, v: Record<string, unknown>) => ({ id: 1, ...v }))
  mockCreateInst.mockReset().mockResolvedValue({ id: 'inst-1' })
})
afterAll(() => { process.env = env })

it('sin permisos devuelve el error del guard', async () => {
  mockGuard.mockResolvedValueOnce({ error: new Response('{}', { status: 403 }) })
  expect((await PUT(req('/api/admin/einvoicing', 'PUT', {}))).status).toBe(403)
})

it('datos fiscales: rechaza activar incompleto o DV errado; guarda y audita lo válido', async () => {
  expect((await PUT(req('/api/admin/einvoicing', 'PUT', { enabled: true, legalName: 'X' }))).status).toBe(400)
  expect((await PUT(req('/api/admin/einvoicing', 'PUT', { taxId: '800197268', taxIdDv: '1' }))).status).toBe(400)
  const body = { enabled: true, legalName: 'Tienda SAS', taxId: '800197268', taxIdDv: '4', address: 'Cl 1', city: 'Cali', email: 'f@t.co' }
  expect((await PUT(req('/api/admin/einvoicing', 'PUT', body))).status).toBe(200)
  expect(mockSave.mock.calls[0][2]).toMatchObject({ enabled: true, taxId: '800197268' })
  expect(mockAudit.mock.calls[0][1]).toMatchObject({ action: 'einvoicing.settings_update' })
})

it('numeración: valida y registra', async () => {
  expect((await CREATE_RANGE(req('/x', 'POST', { docType: 'invoice', rangeFrom: 10, rangeTo: 1 }))).status).toBe(400)
  const r = await CREATE_RANGE(req('/x', 'POST', { docType: 'invoice', prefix: 'fe', rangeFrom: 1, rangeTo: 5000 }))
  expect(r.status).toBe(201)
  expect(mockCreateRange.mock.calls[0][2]).toMatchObject({ prefix: 'FE', rangeFrom: 1, rangeTo: 5000 })
})

it('proveedor: simulado se activa en pruebas y se bloquea en producción; desconocido falla', async () => {
  expect((await SET_PROVIDER(req('/x', 'PUT', { provider: 'otro' }))).status).toBe(400)
  expect((await SET_PROVIDER(req('/x', 'PUT', { provider: 'simulado' }))).status).toBe(200)
  expect(mockSetActive).toHaveBeenCalledWith({}, 't1', 'invoicing', 'inst-1')
  process.env.VERCEL_ENV = 'production'
  expect((await SET_PROVIDER(req('/x', 'PUT', { provider: 'simulado' }))).status).toBe(400)
  expect((await SET_PROVIDER(req('/x', 'PUT', { provider: null }))).status).toBe(200)
})
