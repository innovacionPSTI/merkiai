/**
 * HU-170b · los bordes sensibles del panel reportan con tenant y rol (AC-1/AC-3)
 * y el scrubbing de PII lo hace el ErrorReporter compartido (AC-4).
 */
import { setErrorReporter, scrubContext } from '@merkiai/database'
import { reportAdminError } from '../report'

it('etiqueta scope admin.*, tenant y rol del actor', () => {
  const captured: Array<[unknown, Record<string, unknown>]> = []
  setErrorReporter({ captureException: (e, c) => captured.push([e, c as Record<string, unknown>]), captureMessage: () => undefined })
  const err = new Error('boom')
  reportAdminError(err, 'order.status', { tenantId: 't1', role: 'admin' }, { order: 'ORD-1' })
  expect(captured[0][0]).toBe(err)
  expect(captured[0][1]).toEqual({ scope: 'admin.order.status', tenantId: 't1', extra: { actor_role: 'admin', order: 'ORD-1' } })
  setErrorReporter(null)
})

it('nunca lanza aunque el reporter falle', () => {
  setErrorReporter({ captureException: () => { throw new Error('x') }, captureMessage: () => undefined })
  expect(() => reportAdminError(new Error('e'), 'giftcard.issue', null)).not.toThrow()
  setErrorReporter(null)
})

it('el scrubbing compartido oculta secretos del extra', () => {
  const out = scrubContext({ token: 'abc', password: 'p', order: 'ORD-1' }) as Record<string, unknown>
  expect(out.order).toBe('ORD-1')
  expect(out.token).not.toBe('abc')
  expect(out.password).not.toBe('p')
})
