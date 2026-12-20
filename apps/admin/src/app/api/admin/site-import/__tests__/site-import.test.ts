/**
 * @jest-environment node
 *
 * HU-123 v2 / HU-133 · POST /api/admin/site-import y /api/admin/site-backups
 */
import { NextRequest } from 'next/server'

const mockImport = jest.fn()
const mockRead = jest.fn()
const mockAudit = jest.fn(async () => undefined)
const mockCreate = jest.fn()
const mockSettings = jest.fn()
let mockUser: any = { role: 'admin', tenantId: 't1', email: 'a@x.com' }

jest.mock('@/lib/auth', () => ({ getAdminUser: jest.fn(async () => mockUser) }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@merkiai/database', () => {
  class SitePackageError extends Error {}
  return {
    SitePackageError,
    importSite: (...a: unknown[]) => mockImport(...a),
    readBackupFile: (...a: unknown[]) => mockRead(...a),
    logAudit: (...a: unknown[]) => mockAudit(...a),
    createBackup: (...a: unknown[]) => mockCreate(...a),
    setBackupSettings: (...a: unknown[]) => mockSettings(...a),
    getBackupSettings: async () => ({ schedule: 'off', retention: 7 }),
    listBackups: async () => [],
  }
})

import { POST } from '../route'
import { POST as backupNow, PUT as saveSettings } from '../../site-backups/route'

const post = (body: unknown) => POST(new NextRequest('http://localhost/api/admin/site-import', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) as any)

beforeEach(() => { jest.clearAllMocks(); mockUser = { role: 'admin', tenantId: 't1', email: 'a@x.com' }; mockImport.mockResolvedValue({ plan: { pages: [] }, applied: 2, errors: [] }) })

describe('POST /api/admin/site-import', () => {
  it('previsualiza sin auditar (dryRun) con la estrategia pedida', async () => {
    const res = await post({ package: { kind: 'merkiai.site' }, strategy: 'update', dryRun: true })
    expect(res.status).toBe(200)
    expect(mockImport).toHaveBeenCalledWith({}, 't1', { kind: 'merkiai.site' }, { strategy: 'update', theme: false, storeConfig: false, dryRun: true })
    expect(mockAudit).not.toHaveBeenCalled()
  })
  it('restaura desde un respaldo guardado y audita', async () => {
    mockRead.mockResolvedValue({ kind: 'merkiai.backup' })
    const res = await post({ backupId: 4, theme: true })
    expect(res.status).toBe(200)
    expect(mockRead).toHaveBeenCalledWith({}, 't1', 4)
    expect(mockAudit).toHaveBeenCalledWith({}, expect.objectContaining({ action: 'site.restore', entityId: '4' }))
  })
  it('un paquete inválido → 400; sin permiso de datos → 403', async () => {
    const { SitePackageError } = jest.requireMock('@merkiai/database')
    mockImport.mockRejectedValueOnce(new SitePackageError('El archivo no es un respaldo de sitio de Merkiai.'))
    expect((await post({ package: {} })).status).toBe(400)
    mockUser = { role: 'vendedor', tenantId: 't1', email: 'v@x.com' }
    expect([401, 403]).toContain((await post({ package: {} })).status)
  })
})

describe('/api/admin/site-backups', () => {
  it('crea un respaldo manual y guarda la configuración', async () => {
    mockCreate.mockResolvedValue({ id: 9 })
    const r = await backupNow()
    expect(r.status).toBe(201)
    expect(mockCreate).toHaveBeenCalledWith({}, 't1', { trigger: 'manual', createdBy: 'a@x.com' })
    mockSettings.mockResolvedValue({ schedule: 'daily', retention: 5 })
    const s = await saveSettings(new NextRequest('http://localhost/api/admin/site-backups', { method: 'PUT', body: JSON.stringify({ schedule: 'daily', retention: 5 }) }) as any)
    expect(await s.json()).toEqual({ settings: { schedule: 'daily', retention: 5 } })
  })
})
