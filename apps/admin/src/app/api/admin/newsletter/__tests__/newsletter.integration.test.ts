/**
 * @jest-environment node
 *
 * Tests de integración — GET /api/admin/newsletter
 *                        POST /api/admin/newsletter/send
 */

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockGetAdminUser = jest.fn()
jest.mock('@/lib/auth', () => ({ getAdminUser: () => mockGetAdminUser() }))

const mockSelect = jest.fn()
const mockFrom   = jest.fn(() => ({ select: mockSelect }))
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({ from: mockFrom }) }))
const mockResolveEmailConfig = jest.fn()
const mockSendWithConfig = jest.fn()
jest.mock('@merkiai/database', () => ({
  // HU-439: funciones de datos reales sobre el cliente mock.
  ...require('@merkiai/database/testing').realDataFns(),
  createServerClient: () => ({ from: mockFrom }),
  // HU-175: el envío va por el proveedor de la tienda (Resend, SMTP…).
  resolveEmailConfig: (...a: unknown[]) => mockResolveEmailConfig(...a),
  sendWithConfig: (...a: unknown[]) => mockSendWithConfig(...a),
}))

// Supress fetch calls for Resend
global.fetch = jest.fn()

// ── Imports ───────────────────────────────────────────────────────────────────

import { GET }  from '../route'
import { POST } from '../send/route'
import { NextRequest } from 'next/server'

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeAdminUser(role = 'super_admin') {
  return { id: '1', role }
}

function buildRequest(body?: object): NextRequest {
  return new NextRequest('http://localhost/api/admin/newsletter/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}

// ── GET /api/admin/newsletter ─────────────────────────────────────────────────

describe('GET /api/admin/newsletter', () => {
  beforeEach(() => jest.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockGetAdminUser.mockResolvedValue(null)
    const res = await GET()
    expect(res.status).toBe(401)
  })

  it('returns 403 for unauthorized role', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('despachador'))
    const res = await GET()
    expect(res.status).toBe(403)
  })

  it('returns subscriber list on success', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    const subscribers = [
      { id: 1, email: 'a@test.com', active: true, subscribed_at: '2025-01-01' },
      { id: 2, email: 'b@test.com', active: false, subscribed_at: '2025-01-02' },
    ]
    mockSelect.mockReturnValue({
      order: jest.fn().mockResolvedValue({ data: subscribers, error: null }),
    })

    const res = await GET()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.subscribers).toHaveLength(2)
    expect(json.subscribers[0].email).toBe('a@test.com')
  })

  it('returns 500 on DB error', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    mockSelect.mockReturnValue({
      order: jest.fn().mockResolvedValue({ data: null, error: { message: 'db fail' } }),
    })

    const res = await GET()
    expect(res.status).toBe(500)
    const json = await res.json()
    expect(json.error).toBe('db fail')
  })

  it('allows gestor_tienda role', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('gestor_tienda'))
    mockSelect.mockReturnValue({
      order: jest.fn().mockResolvedValue({ data: [], error: null }),
    })

    const res = await GET()
    expect(res.status).toBe(200)
  })
})

// ── POST /api/admin/newsletter/send ──────────────────────────────────────────

describe('POST /api/admin/newsletter/send', () => {
  const emailConfig = { apiKey: 're_test', fromEmail: 'from@test.com', storeName: 'Test Store', provider: 'resend', source: 'tenant' }
  const activeSubscribers = [
    { email: 'a@test.com' },
    { email: 'b@test.com' },
  ]

  function mockDb(subscribers = activeSubscribers) {
    mockFrom.mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue({ data: subscribers, error: null }),
      }),
    }))
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockResolveEmailConfig.mockResolvedValue(emailConfig)
    mockSendWithConfig.mockResolvedValue(undefined)
  })

  it('returns 401 when unauthenticated', async () => {
    mockGetAdminUser.mockResolvedValue(null)
    const res = await POST(buildRequest({ subject: 'Test', body: 'Hello' }))
    expect(res.status).toBe(401)
  })

  it('returns 403 for unauthorized role', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('despachador'))
    const res = await POST(buildRequest({ subject: 'Test', body: 'Hello' }))
    expect(res.status).toBe(403)
  })

  it('returns 400 when subject is missing', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    const res = await POST(buildRequest({ body: 'Hello' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/asunto/i)
  })

  it('returns 400 when body is missing', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    const res = await POST(buildRequest({ subject: 'Test' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/cuerpo/i)
  })

  it('returns 422 when email is not configured (marketing never uses the platform fallback)', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    mockResolveEmailConfig.mockResolvedValue(null)
    mockDb()
    const res = await POST(buildRequest({ subject: 'Test', body: 'Hello' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toMatch(/correo no está configurado/i)
    expect(mockResolveEmailConfig.mock.calls[0][2]).toEqual({ purpose: 'marketing' })
  })

  it('returns 422 when there are no active subscribers', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    mockDb([])
    const res = await POST(buildRequest({ subject: 'Test', body: 'Hello' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toMatch(/suscriptores/i)
  })

  it('sends one email per subscriber (recipients never see each other)', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    mockDb()
    const res = await POST(buildRequest({ subject: 'Test Subject', body: 'Hello world' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true, total: 2, sent: 2, failed: 0 })
    expect(mockSendWithConfig).toHaveBeenCalledTimes(2)
    expect(mockSendWithConfig.mock.calls.map((c) => c[1].to)).toEqual([['a@test.com'], ['b@test.com']])
    expect(mockSendWithConfig.mock.calls[0][1].from).toBe('Test Store <from@test.com>')
  })

  it('counts failed when the provider fails', async () => {
    mockGetAdminUser.mockResolvedValue(makeAdminUser('admin'))
    mockDb()
    mockSendWithConfig.mockRejectedValue(new Error('down'))
    const res = await POST(buildRequest({ subject: 'Test', body: 'Hello' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.failed).toBe(2)
    expect(json.sent).toBe(0)
  })
})
