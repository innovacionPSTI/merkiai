import { messagingProviderFrom, toE164, orderMessage, orderMessageKindFor, WhatsAppCloudProvider, TwilioSmsProvider } from '../index'
import { sendOrderMessage } from '../../../queries/messaging'

const fakeFetch = (status = 200) => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const f = (async (url: string, init: RequestInit = {}) => { calls.push({ url, init }); return new Response('{}', { status }) }) as unknown as typeof fetch
  return { f, calls }
}

describe('HU-153 · mensajería', () => {
  it('teléfono a E.164 con el código del país', () => {
    expect(toE164('300 123 4567', '57')).toBe('+573001234567')
    expect(toE164('+57 300-123-4567', '57')).toBe('+573001234567')
    expect(toE164('573001234567', '57')).toBe('+573001234567')
    expect(toE164('0034 600 123 456', '34')).toBe('+34600123456')
    expect(toE164('55 1234 5678', '52')).toBe('+525512345678')
    expect(toE164('123', '57')).toBeNull()
    expect(toE164('', '57')).toBeNull()
  })
  it('qué eventos avisan (nunca ventas de la caja)', () => {
    expect(orderMessageKindFor('order.paid', {})).toBe('paid')
    expect(orderMessageKindFor('order.paid', { channel: 'pos' })).toBeNull()
    expect(orderMessageKindFor('order.status_changed', { status: 'shipped' })).toBe('shipped')
    expect(orderMessageKindFor('order.status_changed', { status: 'delivered' })).toBe('delivered')
    expect(orderMessageKindFor('order.status_changed', { status: 'processing' })).toBeNull()
  })
  it('texto y variables de la plantilla', () => {
    const m = orderMessage('shipped', { customerName: 'Ana María Pérez', orderNumber: 'MK-1001', storeName: 'Café Sur', tracking: 'GUIA123' })
    expect(m.params).toEqual(['Ana', 'MK-1001', 'Café Sur', 'GUIA123'])
    expect(m.text).toContain('va en camino')
    expect(orderMessage('paid', { customerName: null, orderNumber: 'X', storeName: 'T', total: '$10' }).params).toEqual(['Hola', 'X', 'T', '$10'])
  })
  it('WhatsApp envía la plantilla configurada (y omite los avisos sin plantilla)', async () => {
    const { f, calls } = fakeFetch()
    const p = new WhatsAppCloudProvider({ accessToken: 'tok', phoneNumberId: '99', language: 'es', templates: { paid: 'pedido_pagado' } }, f)
    await p.send('+573001234567', orderMessage('paid', { customerName: 'Ana', orderNumber: 'MK-1', storeName: 'T', total: '$10' }))
    expect(calls[0].url).toBe('https://graph.facebook.com/v21.0/99/messages')
    const body = JSON.parse(String(calls[0].init.body))
    expect(body).toMatchObject({ to: '573001234567', type: 'template', template: { name: 'pedido_pagado', language: { code: 'es' } } })
    expect(body.template.components[0].parameters.map((x: { text: string }) => x.text)).toEqual(['Ana', 'MK-1', 'T', '$10'])
    await p.send('+573001234567', orderMessage('shipped', { customerName: 'Ana', orderNumber: 'MK-1', storeName: 'T' }))
    expect(calls).toHaveLength(1)
  })
  it('Twilio envía SMS con autenticación básica; error del proveedor se propaga', async () => {
    const { f, calls } = fakeFetch()
    await new TwilioSmsProvider({ accountSid: 'AC1', authToken: 'x', from: '+15005550006' }, f).send('+573001234567', orderMessage('delivered', { customerName: 'Ana', orderNumber: 'MK-1', storeName: 'T' }))
    expect(calls[0].url).toContain('/Accounts/AC1/Messages.json')
    const form = new URLSearchParams(String(calls[0].init.body))
    expect(form.get('To')).toBe('+573001234567')
    expect(form.get('Body')).toContain('fue entregado')
    const bad = fakeFetch(400)
    await expect(new TwilioSmsProvider({ accountSid: 'AC1', authToken: 'x', from: '+1' }, bad.f).send('+57300', orderMessage('paid', { customerName: 'a', orderNumber: '1', storeName: 't' }))).rejects.toThrow(/twilio 400/)
  })
  it('elige el proveedor según la instancia', () => {
    expect(messagingProviderFrom('whatsapp_cloud', { access_token: 't', phone_number_id: '1' })?.channel).toBe('whatsapp')
    expect(messagingProviderFrom('twilio_sms', { account_sid: 'AC', auth_token: 't', from_number: '+1' })?.channel).toBe('sms')
    expect(messagingProviderFrom('twilio_sms', { account_sid: 'AC' })).toBeNull()
  })
  it('solo escribe a quien lo autorizó y tiene teléfono válido', async () => {
    const send = jest.fn(async () => undefined)
    const provider = { name: 'x', channel: 'sms' as const, send }
    const base = { order_number: 'MK-1', customer_name: 'Ana', customer_phone: '3001234567', total: 100, currency: 'COP' }
    const opts = { storeName: 'T', callingCode: '57', provider }
    expect(await sendOrderMessage({} as never, 't1', 'paid', { ...base, messaging_opt_in: false }, opts)).toBe('skipped')
    expect(await sendOrderMessage({} as never, 't1', 'paid', { ...base, messaging_opt_in: true, customer_phone: 'abc' }, opts)).toBe('skipped')
    expect(await sendOrderMessage({} as never, 't1', 'paid', { ...base, messaging_opt_in: true }, opts)).toBe('sent')
    expect(send).toHaveBeenCalledWith('+573001234567', expect.objectContaining({ kind: 'paid' }))
  })
})
