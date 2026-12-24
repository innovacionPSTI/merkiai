import { createHmac } from 'node:crypto'
import { suppressionFromResendEvent, normalizeSuppressedEmail, addressOf, withSuppressionHook, suppressionHookOf, isPermanentRecipientFailure } from '../email-suppression'
import { verifySvixSignature } from '../email-webhook'
import { sendRawEmail, EmailSuppressedError } from '../email'
import { SmtpError } from '../../providers/email'

const mockSend = jest.fn()
jest.mock('../../providers/email', () => {
  const actual = jest.requireActual('../../providers/email')
  return { ...actual, getEmailProvider: () => ({ name: 'mock', send: (p: unknown) => mockSend(p) }) }
})

describe('HU-161 · eventos de Resend → supresión', () => {
  it('rebote permanente y queja suprimen; temporal y entregado no', () => {
    expect(suppressionFromResendEvent({ type: 'email.bounced', data: { to: ['Ana <ANA@x.co>'], bounce: { type: 'Permanent', subType: 'General', message: 'No such user' } } }))
      .toEqual({ emails: ['ana@x.co'], reason: 'bounce', detail: 'General · No such user' })
    expect(suppressionFromResendEvent({ type: 'email.complained', data: { to: 'b@x.co' } })).toMatchObject({ emails: ['b@x.co'], reason: 'complaint' })
    expect(suppressionFromResendEvent({ type: 'email.bounced', data: { to: ['c@x.co'], bounce: { type: 'Transient' } } })).toBeNull()
    expect(suppressionFromResendEvent({ type: 'email.delivered', data: { to: ['c@x.co'] } })).toBeNull()
    expect(suppressionFromResendEvent({ type: 'email.bounced', data: { to: ['no-es-correo'] } })).toBeNull()
    expect(suppressionFromResendEvent(null)).toBeNull()
  })
  it('normaliza direcciones', () => {
    expect(normalizeSuppressedEmail(' A@B.co ')).toBe('a@b.co')
    expect(normalizeSuppressedEmail('x')).toBeNull()
    expect(addressOf('Tienda <T@x.co>')).toBe('t@x.co')
    expect(isPermanentRecipientFailure(550)).toBe(true)
    expect(isPermanentRecipientFailure(451)).toBe(false)
  })
  it('el gancho no se ve al serializar las credenciales', () => {
    const creds = withSuppressionHook({ api_key: 'k' } as Record<string, unknown>, { check: async () => new Set(), add: async () => undefined })
    expect(JSON.stringify(creds)).toBe('{"api_key":"k"}')
    expect(Object.keys(creds)).toEqual(['api_key'])
    expect(suppressionHookOf(creds)).not.toBeNull()
    expect(suppressionHookOf({ ...creds })).toBeNull() // una copia por spread no lo lleva
  })
})

describe('HU-161 · firma Svix', () => {
  const secret = 'whsec_' + Buffer.from('clave-de-prueba-0123456789').toString('base64')
  const sign = (id: string, ts: string, body: string) => 'v1,' + createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${body}`).digest('base64')
  const now = 1_800_000_000_000
  const ts = String(now / 1000)
  it('acepta la firma válida (entre varias) y rechaza cuerpo, tiempo o secreto distintos', () => {
    const body = '{"type":"email.bounced"}'
    const sig = sign('msg_1', ts, body)
    expect(verifySvixSignature({ secret, id: 'msg_1', timestamp: ts, signature: `v1,AAAA ${sig}`, body, now })).toBe(true)
    expect(verifySvixSignature({ secret, id: 'msg_1', timestamp: ts, signature: sig, body: body + ' ', now })).toBe(false)
    expect(verifySvixSignature({ secret, id: 'msg_1', timestamp: ts, signature: sig, body, now: now + 600_000 })).toBe(false)
    expect(verifySvixSignature({ secret: 'whsec_' + Buffer.from('otra').toString('base64'), id: 'msg_1', timestamp: ts, signature: sig, body, now })).toBe(false)
    expect(verifySvixSignature({ secret, id: null, timestamp: ts, signature: sig, body, now })).toBe(false)
    expect(verifySvixSignature({ secret: '', id: 'msg_1', timestamp: ts, signature: sig, body, now })).toBe(false)
  })
})

describe('HU-161 · el envío respeta la lista', () => {
  beforeEach(() => mockSend.mockReset())
  const cfg = (blocked: string[], add = jest.fn()) => ({ apiKey: 'k', fromEmail: 'tienda@x.co', storeName: 'T', emailProvider: 'smtp', credentials: withSuppressionHook({ host: 'h' } as Record<string, string | undefined>, { check: async (e: string[]) => new Set(e.filter((x) => blocked.includes(x))), add }) })

  it('no envía a una dirección suprimida', async () => {
    await expect(sendRawEmail(cfg(['ana@x.co']), { to: 'Ana@x.co', subject: 's', html: 'h' })).rejects.toBeInstanceOf(EmailSuppressedError)
    expect(mockSend).not.toHaveBeenCalled()
  })
  it('envía normal si no está suprimida', async () => {
    await sendRawEmail(cfg(['otro@x.co']), { to: 'ana@x.co', subject: 's', html: 'h' })
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ to: ['ana@x.co'] }))
  })
  it('un rechazo permanente SMTP del destinatario la agrega a la lista', async () => {
    const add = jest.fn(async () => undefined)
    mockSend.mockRejectedValueOnce(new SmtpError('SMTP RCPT TO: 550 5.1.1 user unknown', 550))
    await expect(sendRawEmail(cfg([], add), { to: 'nadie@x.co', subject: 's', html: 'h' })).rejects.toThrow(/550/)
    expect(add).toHaveBeenCalledWith('nadie@x.co', expect.stringContaining('550'))
  })
  it('un rechazo del remitente o temporal no suprime al destinatario', async () => {
    const add = jest.fn(async () => undefined)
    mockSend.mockRejectedValueOnce(new SmtpError('SMTP MAIL FROM: 550 sender rejected', 550))
    await expect(sendRawEmail(cfg([], add), { to: 'a@x.co', subject: 's', html: 'h' })).rejects.toThrow()
    mockSend.mockRejectedValueOnce(new SmtpError('SMTP RCPT TO: 451 try later', 451))
    await expect(sendRawEmail(cfg([], add), { to: 'a@x.co', subject: 's', html: 'h' })).rejects.toThrow()
    expect(add).not.toHaveBeenCalled()
  })
  it('sin gancho (config armada a mano) envía igual', async () => {
    await sendRawEmail({ apiKey: 'k', fromEmail: 'f@x.co' }, { to: 'a@x.co', subject: 's', html: 'h' })
    expect(mockSend).toHaveBeenCalled()
  })
})
