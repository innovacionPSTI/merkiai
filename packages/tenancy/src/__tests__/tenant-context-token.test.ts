import { signTenantContext, verifyTenantContext, verifyTenantContexts } from '../tenant-context-token'
import { MissingTenantContextError } from '../context'

const S = 'secreto-de-prueba-0123456789abcdef'
const T = '11111111-2222-3333-4444-555555555555'

describe('HU-198 · contexto de tenant firmado', () => {
  it('firma y verifica con audiencia y correlación', async () => {
    const tk = await signTenantContext({ tenantId: T, audience: 'admin', correlationId: 'req-1' }, S)
    await expect(verifyTenantContext(tk, S, { audience: 'admin' })).resolves.toEqual({ tenantId: T, correlationId: 'req-1' })
  })
  it('fail-closed: ausente, otra firma, otra audiencia, vencido, manipulado', async () => {
    const tk = await signTenantContext({ tenantId: T, audience: 'admin', ttlSec: 60, now: 1_000_000_000_000 }, S)
    await expect(verifyTenantContext(null, S, { audience: 'admin' })).rejects.toBeInstanceOf(MissingTenantContextError)
    await expect(verifyTenantContext(tk, 'otro-secreto-0123456789abcdef', { audience: 'admin', now: 1_000_000_000_000 })).rejects.toThrow(/firma/)
    await expect(verifyTenantContext(tk, S, { audience: 'web', now: 1_000_000_000_000 })).rejects.toThrow(/audiencia/)
    await expect(verifyTenantContext(tk, S, { audience: 'admin', now: 1_000_000_000_000 + 10 * 60_000 })).rejects.toThrow(/vencido/)
    const [v, p, sig] = tk.split('.')
    const forged = JSON.parse(Buffer.from(p, 'base64url').toString()); forged.tid = '99999999-2222-3333-4444-555555555555'
    await expect(verifyTenantContext(`${v}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`, S, { audience: 'admin', now: 1_000_000_000_000 })).rejects.toThrow(/firma/)
  })
  it('no firma sin secreto fuerte ni con un tenant inválido', async () => {
    await expect(signTenantContext({ tenantId: T, audience: 'admin' }, 'corto')).rejects.toBeInstanceOf(MissingTenantContextError)
    await expect(signTenantContext({ tenantId: 'x', audience: 'admin' }, S)).rejects.toThrow(/tenant/)
  })
  it('lista: devuelve solo los válidos y cuenta los rechazados', async () => {
    const ok = await signTenantContext({ tenantId: T, audience: 'admin' }, S)
    expect(await verifyTenantContexts([ok, ok, 'x.y.z', 5], S, 'admin')).toEqual({ tenantIds: [T], rejected: 1 })
    expect(await verifyTenantContexts(undefined, S, 'admin')).toEqual({ tenantIds: [], rejected: 0 })
  })
})
