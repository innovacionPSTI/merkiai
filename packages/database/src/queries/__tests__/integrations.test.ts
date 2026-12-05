/**
 * HU-165 · webhooks y API pública: firma verificable, SSRF, reintentos, llaves.
 */
import {
  validateWebhookUrl, isPrivateAddress, signWebhook, verifyWebhookSignature, nextAttempt, tenantFromApiKey,
  deliverDueWebhooks, createApiKey, verifyApiKey, toApiOrder, RETRY_DELAYS_MS,
} from '../integrations'
import { sealCredentials, parseKeyring } from '../../lib/secret-box'

it('URL del destino: solo https público', () => {
  expect(validateWebhookUrl('https://erp.ejemplo.com/hooks')).toMatchObject({ ok: true })
  expect(validateWebhookUrl('http://erp.ejemplo.com')).toMatchObject({ ok: false })
  expect(validateWebhookUrl('https://localhost/x')).toMatchObject({ ok: false })
  expect(validateWebhookUrl('https://10.0.0.5/x')).toMatchObject({ ok: false })
  expect(validateWebhookUrl('https://user:pw@x.com')).toMatchObject({ ok: false })
  expect(validateWebhookUrl('https://x.com:22')).toMatchObject({ ok: false })
  expect(isPrivateAddress('169.254.169.254')).toBe(true)
  expect(isPrivateAddress('::ffff:127.0.0.1')).toBe(true)
  expect(isPrivateAddress('8.8.8.8')).toBe(false)
})

it('firma HMAC verificable con tolerancia de tiempo', () => {
  const body = '{"a":1}'
  const h = signWebhook('whsec_x', body, 1_000)
  expect(h).toMatch(/^t=1000,v1=[0-9a-f]{64}$/)
  expect(verifyWebhookSignature('whsec_x', body, h, 1_100)).toBe(true)
  expect(verifyWebhookSignature('whsec_x', body + ' ', h, 1_100)).toBe(false)
  expect(verifyWebhookSignature('otro', body, h, 1_100)).toBe(false)
  expect(verifyWebhookSignature('whsec_x', body, h, 2_000)).toBe(false)
})

it('reintentos con backoff y luego «dead»', () => {
  expect(nextAttempt(1, 0)).toEqual({ status: 'failed', next: new Date(RETRY_DELAYS_MS[0]).toISOString() })
  expect(nextAttempt(5, 0).status).toBe('failed')
  expect(nextAttempt(6, 0)).toEqual({ status: 'dead', next: null })
})

it('llave de API: el tenant viaja en la llave; formato estricto', () => {
  const tenant = '0f8e1c2a-1111-4222-8333-944455556666'
  expect(tenantFromApiKey(`mk_${tenant.replace(/-/g, '')}_${'a'.repeat(32)}`)).toBe(tenant)
  expect(tenantFromApiKey('mk_xx_yy')).toBeNull()
})

function fakeDb(rows: Record<string, unknown[]>) {
  const updates: Array<{ table: string; values: unknown }> = []
  const inserts: Array<{ table: string; values: unknown }> = []
  const from = (table: string) => {
    const c: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'in', 'lte', 'order', 'limit', 'is', 'lt', 'gte']) c[k] = () => c
    c.maybeSingle = async () => ({ data: rows[table]?.[0] ?? null, error: null })
    c.single = async () => ({ data: { id: 1, name: 'ERP', prefix: 'mk_…', scopes: ['orders:read'] }, error: null })
    c.update = (values: unknown) => { updates.push({ table, values }); return { eq: () => ({ then: (r: (v: unknown) => void) => r({ error: null }), eq: () => ({ is: async () => ({}) }) }) } }
    c.insert = (values: unknown) => { inserts.push({ table, values }); return c }
    ;(c as { then: unknown }).then = (r: (v: unknown) => void) => r({ data: rows[table] ?? [], error: null })
    return c
  }
  return { db: { from } as never, updates, inserts }
}

it('entrega: firma, éxito y fallo con reintento; bloquea destino interno', async () => {
  const keyring = parseKeyring('')
  const delivery = (id: number, url: string) => ({ id, event: 'order.paid', event_id: `e${id}`, payload: { type: 'order.paid' }, attempts: 0, endpoint: { url, secret: sealCredentials({ secret: 'whsec_k' }, keyring), active: true } })
  const { db, updates } = fakeDb({ webhook_deliveries: [delivery(1, 'https://ok.ejemplo.com/h'), delivery(2, 'https://falla.ejemplo.com/h'), delivery(3, 'https://interno.ejemplo.com/h')] })
  const fetchMock = jest.fn(async (url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>
    expect(verifyWebhookSignature('whsec_k', String(init.body), h['merkiai-signature'], 1_000)).toBe(true)
    return { status: url.includes('ok.') ? 200 : 500 } as Response
  })
  const resolve = async (host: string) => (host.startsWith('interno') ? ['10.1.1.1'] : ['93.184.216.34'])
  const r = await deliverDueWebhooks(db, 't1', 50, { fetch: fetchMock as never, resolve, now: () => 1_000_000 })
  expect(r).toEqual({ delivered: 1, failed: 2, dead: 0 })
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(updates[2].values).toMatchObject({ status: 'failed', last_error: 'el destino resuelve a una red interna' })
})

it('crear y verificar llave: solo se guarda el hash; revocada no sirve', async () => {
  const tenant = '0f8e1c2a-1111-4222-8333-944455556666'
  const { db, inserts } = fakeDb({})
  const { key } = await createApiKey(db, tenant, { name: 'ERP', scopes: ['orders:read', 'admin:all'], createdBy: 'a@b.co' })
  const saved = inserts[0].values as { key_hash: string; scopes: string[]; prefix: string }
  expect(saved.key_hash).toMatch(/^[0-9a-f]{64}$/)
  expect(JSON.stringify(saved)).not.toContain(key)
  expect(saved.scopes).toEqual(['orders:read'])
  expect(tenantFromApiKey(key)).toBe(tenant)
  const { db: db2 } = fakeDb({ api_keys: [{ id: 3, scopes: ['orders:read'], revoked_at: '2026-01-01' }] })
  expect(await verifyApiKey(db2, tenant, key)).toBeNull()
})

it('pedido para la API: agrupa cliente y dirección', () => {
  expect(toApiOrder({ id: 1, customer_name: 'Ana', customer_email: 'a@x.co', customer_phone: null, shipping_addr: { city: 'Cali' }, total: 10 }))
    .toEqual({ id: 1, total: 10, customer: { name: 'Ana', email: 'a@x.co', phone: null }, shipping_address: { city: 'Cali' } })
})
