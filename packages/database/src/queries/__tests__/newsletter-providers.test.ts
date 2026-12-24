import { createHash } from 'node:crypto'
import { marketingProviderFrom, BeehiivProvider, MailchimpProvider, BrevoProvider } from '../marketing'
import { parseNewsletterUnsubscribe, unsubscribeUrl, isUnsubscribeToken } from '../newsletter'

const TOKEN = '11111111-2222-4333-8444-555555555555'
type Call = { url: string; init: RequestInit }
const fakeFetch = (responses: Array<{ status: number; body?: unknown }>) => {
  const calls: Call[] = []
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    const r = responses.shift() ?? { status: 200 }
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
  return { f, calls }
}

describe('HU-163 · proveedores de newsletter', () => {
  it('elige el proveedor según la instancia y exige sus datos', () => {
    expect(marketingProviderFrom('beehiiv', { api_key: 'k', publication_id: 'pub_1' })?.provider.name).toBe('beehiiv')
    expect(marketingProviderFrom('beehiiv', { api_key: 'k' })).toBeNull()
    expect(marketingProviderFrom('mailchimp', { api_key: 'abc-us21', list_id: 'L1' })?.provider.name).toBe('mailchimp')
    expect(marketingProviderFrom('mailchimp', { api_key: 'sin-centro', list_id: 'L1' })).toBeNull()
    expect(marketingProviderFrom('otro', { api_key: 'k' })).toBeNull()
  })

  it('Beehiiv: alta con doble confirmación y baja por id', async () => {
    const { f, calls } = fakeFetch([{ status: 201 }, { status: 200, body: { data: { id: 'sub_9' } } }, { status: 200 }])
    const p = new BeehiivProvider('key', 'pub_1', true, f)
    await p.upsertContact({ email: 'ana@x.co' })
    expect(calls[0].url).toBe('https://api.beehiiv.com/v2/publications/pub_1/subscriptions')
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ email: 'ana@x.co', double_opt_override: 'on', reactivate_existing: true })
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer key')
    await p.unsubscribe('ana@x.co')
    expect(calls[1].url).toContain('/subscriptions/by_email/ana%40x.co')
    expect(calls[2].url).toContain('/subscriptions/sub_9')
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ unsubscribe: true })
  })

  it('Beehiiv: dar de baja a quien no existe no es error', async () => {
    const { f, calls } = fakeFetch([{ status: 404 }])
    await new BeehiivProvider('key', 'pub_1', false, f).unsubscribe('nadie@x.co')
    expect(calls).toHaveLength(1)
  })

  it('Mailchimp: miembro por hash MD5, «pending» con doble confirmación, baja con PATCH', async () => {
    const { f, calls } = fakeFetch([{ status: 200 }, { status: 200 }])
    const p = new MailchimpProvider('abc-us21', 'L1', true, f)
    await p.upsertContact({ email: 'Ana@X.co', name: 'Ana María Pérez' })
    const hash = createHash('md5').update('ana@x.co').digest('hex')
    expect(calls[0].url).toBe(`https://us21.api.mailchimp.com/3.0/lists/L1/members/${hash}`)
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ status_if_new: 'pending', merge_fields: { FNAME: 'Ana', LNAME: 'María Pérez' } })
    await p.unsubscribe('ana@x.co')
    expect(calls[1].init.method).toBe('PATCH')
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ status: 'unsubscribed' })
  })

  it('Brevo: la baja bloquea el contacto; error del proveedor se propaga', async () => {
    const { f, calls } = fakeFetch([{ status: 204 }, { status: 500 }])
    const p = new BrevoProvider('key', f)
    await p.unsubscribe('a@x.co')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ emailBlacklisted: true })
    await expect(p.unsubscribe('a@x.co')).rejects.toThrow(/brevo 500/)
  })
})

describe('HU-163 · bajas entrantes y enlace de baja', () => {
  it('reconoce bajas de Mailchimp, Beehiiv y Brevo; ignora el resto', () => {
    expect(parseNewsletterUnsubscribe('application/x-www-form-urlencoded', 'type=unsubscribe&data%5Bemail%5D=Ana%40x.co')).toBe('ana@x.co')
    expect(parseNewsletterUnsubscribe('application/x-www-form-urlencoded', 'type=subscribe&data%5Bemail%5D=a%40x.co')).toBeNull()
    expect(parseNewsletterUnsubscribe('application/json', JSON.stringify({ event_type: 'subscription.deleted', data: { email: 'b@x.co' } }))).toBe('b@x.co')
    expect(parseNewsletterUnsubscribe('application/json', JSON.stringify({ event: 'unsubscribed', email: 'c@x.co' }))).toBe('c@x.co')
    expect(parseNewsletterUnsubscribe('application/json', JSON.stringify({ event_type: 'subscription.created', data: { email: 'd@x.co' } }))).toBeNull()
    expect(parseNewsletterUnsubscribe('application/json', 'no-json')).toBeNull()
  })
  it('enlace personal de baja solo con token válido y dominio', () => {
    expect(isUnsubscribeToken(TOKEN)).toBe(true)
    expect(isUnsubscribeToken('x')).toBe(false)
    expect(unsubscribeUrl('https://tienda.co/', TOKEN)).toBe(`https://tienda.co/newsletter/baja?t=${TOKEN}`)
    expect(unsubscribeUrl('', TOKEN)).toBeNull()
    expect(unsubscribeUrl('https://tienda.co', 'malo')).toBeNull()
  })
})

import { marketingEventAllowed, newsletterSentFromPlatform, marketingOriginTag, syncMarketingContact } from '../marketing'

describe('HU-163 · qué se sincroniza y quién envía', () => {
  it('Beehiiv/Mailchimp: por defecto solo el boletín; «todos» agrega el resto; Brevo siempre por listas', () => {
    expect(marketingEventAllowed('beehiiv', {}, 'newsletter')).toBe(true)
    expect(marketingEventAllowed('beehiiv', {}, 'lead')).toBe(false)
    expect(marketingEventAllowed('mailchimp', { sync_scope: 'boletin' }, 'customer')).toBe(false)
    expect(marketingEventAllowed('mailchimp', { sync_scope: 'Todos' }, 'request')).toBe(true)
    expect(marketingEventAllowed('brevo', {}, 'lead')).toBe(true)
  })
  it('envío desde la plataforma y etiquetas de origen', () => {
    expect(newsletterSentFromPlatform({ newsletter_from_platform: 'Sí' })).toBe(true)
    expect(newsletterSentFromPlatform({ newsletter_from_platform: 'no' })).toBe(false)
    expect(newsletterSentFromPlatform(null)).toBe(false)
    expect(marketingOriginTag('newsletter')).toBe('merkiai-boletin')
    expect(marketingOriginTag('lead')).toBe('merkiai-formulario')
  })
  it('Mailchimp etiqueta el origen del contacto', async () => {
    const { f, calls } = fakeFetch([{ status: 200 }, { status: 204 }])
    await new MailchimpProvider('abc-us21', 'L1', false, f).upsertContact({ email: 'a@x.co', attributes: { MERKIAI_ORIGIN: 'merkiai-formulario' } })
    expect(calls[1].url).toMatch(/\/members\/[0-9a-f]{32}\/tags$/)
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ tags: [{ name: 'merkiai-formulario', status: 'active' }] })
  })
  it('syncMarketingContact respeta el alcance (lead no va a Beehiiv por defecto)', async () => {
    const realFetch = global.fetch
    const spy = jest.fn(async () => new Response(null, { status: 201 }))
    global.fetch = spy as unknown as typeof fetch
    const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { provider: 'beehiiv', enabled: true, credentials: { api_key: 'k', publication_id: 'pub_1' } }, error: null }) }) }) }) }) }) } as never
    try {
      expect(await syncMarketingContact(db, 't1', 'lead', { email: 'a@x.co' })).toBe(false)
      expect(spy).not.toHaveBeenCalled()
      expect(await syncMarketingContact(db, 't1', 'newsletter', { email: 'a@x.co' })).toBe(true)
      expect(JSON.parse(String((spy.mock.calls[0] as unknown[])[1] && ((spy.mock.calls[0] as unknown[])[1] as RequestInit).body))).toMatchObject({ utm_medium: 'merkiai-boletin' })
    } finally { global.fetch = realFetch }
  })
})
