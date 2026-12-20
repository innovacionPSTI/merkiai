/** HU-199 · contexto de logs (request_id, tenant, correlación) en safeLog. */
import { AsyncLocalStorage } from 'async_hooks'
;(globalThis as unknown as { AsyncLocalStorage: unknown }).AsyncLocalStorage = AsyncLocalStorage

describe('withLogContext + safeLog', () => {
  it('agrega el contexto a cada línea y lo anida', async () => {
    jest.resetModules()
    const { withLogContext, safeLog, getLogContext } = await import('../redact')
    const lines: string[] = []
    const spy = jest.spyOn(console, 'info').mockImplementation((l: string) => { lines.push(l) })
    await withLogContext({ requestId: 'req-1', tenantId: 't1' }, async () => {
      await Promise.resolve()
      withLogContext({ correlationId: 'evt-9' }, () => safeLog('info', 'x', 'hola'))
      expect(getLogContext()).toEqual({ requestId: 'req-1', tenantId: 't1' })
    })
    safeLog('info', 'x', 'fuera')
    spy.mockRestore()
    expect(JSON.parse(lines[0])).toMatchObject({ request_id: 'req-1', tenant_id: 't1', correlation_id: 'evt-9', message: 'hola' })
    expect(JSON.parse(lines[1]).request_id).toBeUndefined()
  })
})
