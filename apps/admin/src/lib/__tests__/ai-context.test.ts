/**
 * @jest-environment node
 *
 * HU-477 · Registro persistente y respuesta a abuso: alerta + auditoría + bloqueo
 * temporal del actor (solo una vez por ventana).
 */
const mockInsert = jest.fn()
const mockRecent = jest.fn()
const mockAudit = jest.fn()
const mockSafeLog = jest.fn()
jest.mock('@/lib/admin-db', () => ({ getAdminDb: () => ({}) }))
jest.mock('@/lib/entitlements', () => ({ getTenantEntitlements: async () => ({ entitlements: null }), resolveLimit: () => null, LIMITS: {} }))
jest.mock('@merkiai/database', () => {
  const real = jest.requireActual('../../../../../packages/database/src/queries/ai-events')
  return {
    assessAIAbuse: real.assessAIAbuse, AI_ABUSE_RULES: real.AI_ABUSE_RULES, aiActorHash: real.aiActorHash,
    insertAIEvent: (...a: unknown[]) => mockInsert(...a),
    listRecentAIEvents: (...a: unknown[]) => mockRecent(...a),
    logAudit: (...a: unknown[]) => mockAudit(...a),
    safeLog: (...a: unknown[]) => mockSafeLog(...a),
    aiEnabledForTenant: async () => true,
    aiProviderFromEnv: () => ({ name: 'mock' }), createDbAIQuota: () => ({}), logAIEvent: () => undefined,
  }
})
import { recordAIEvent, buildAIContext, __resetAIBlocks } from '../ai-context'
import { __resetRateLimit } from '../rate-limit'

const actor = { email: 'Ana@Tienda.co', role: 'admin' }
const ev = (outcome: string, signals: string[] = []) => ({ tenantId: 't1', task: 'product_copy' as const, outcome: outcome as never, latencyMs: 10, injectionSignals: signals })
const row = (outcome: string, now: number, signals: string[] = []) => ({ outcome, injection_signals: signals, created_at: new Date(now - 1000).toISOString() })

beforeEach(() => { __resetAIBlocks(); __resetRateLimit(); [mockInsert, mockRecent, mockAudit, mockSafeLog].forEach((m) => m.mockReset()) })

it('persiste con huella del actor (no el correo)', async () => {
  mockRecent.mockResolvedValue([])
  await recordAIEvent(ev('ok'), actor)
  const [, , hash] = mockInsert.mock.calls[0]
  expect(hash).toMatch(/^[0-9a-f]{24}$/)
  expect(JSON.stringify(mockInsert.mock.calls[0])).not.toContain('Ana@')
})

it('3 bloqueos por inyección en 10 min → alerta, auditoría y bloqueo del actor', async () => {
  const now = Date.now()
  mockRecent.mockResolvedValue([row('blocked_input', now), row('blocked_input', now), row('blocked_input', now)])
  expect(await recordAIEvent(ev('blocked_input', ['override']), actor, now)).toBe('injection_repeated')
  expect(mockSafeLog).toHaveBeenCalledWith('error', 'ai', 'ai.abuse.injection_repeated', expect.anything())
  expect(mockAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'ai.abuse' }))
  const ctx = buildAIContext('t1', actor, null)
  expect(await ctx.rateLimit!()).toBe(false)
  // segunda detección dentro del bloqueo: no repite auditoría
  await recordAIEvent(ev('blocked_input'), actor, now)
  expect(mockAudit).toHaveBeenCalledTimes(1)
})

it('intento de alcanzar otras tiendas dispara alerta a la primera', async () => {
  const now = Date.now()
  mockRecent.mockResolvedValue([row('blocked_input', now, ['cross_tenant'])])
  expect(await recordAIEvent(ev('blocked_input', ['cross_tenant']), actor, now)).toBe('cross_tenant')
})

it('otro usuario de la misma tienda no queda bloqueado', async () => {
  const now = Date.now()
  mockRecent.mockResolvedValue([row('blocked_input', now), row('blocked_input', now), row('blocked_input', now)])
  await recordAIEvent(ev('blocked_input'), actor, now)
  expect(await buildAIContext('t1', { email: 'otro@tienda.co' }, null).rateLimit!()).toBe(true)
})
