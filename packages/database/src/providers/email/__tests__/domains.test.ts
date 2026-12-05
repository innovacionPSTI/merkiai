/**
 * HU-175 · ADR-013 · Correo por tienda: verificación de dominio (API del proveedor
 * o DNS), SMTP propio y respaldo de plataforma solo para trials.
 */
import {
  ResendDomainVerifier, DnsDomainVerifier, getDomainVerifier, senderDomain, blocksActivation, mapResendStatus,
} from '../domains'
import { SmtpProvider, smtpConfigFromCreds, sendSmtp, verifySmtp, buildMime, encodeHeader, type SmtpSocket } from '../SmtpProvider'
import { getEmailProvider } from '../index'
import { resolveEmailConfig, setPlatformEmailFallbackPolicy, createTrialFallbackPolicy } from '../../../lib/email-config'

const NOW = () => new Date('2026-12-04T10:00:00Z')

// ── Resend ───────────────────────────────────────────────────────────────────
function fakeFetch(routes: Record<string, { status: number; body?: unknown }>) {
  const calls: string[] = []
  const f = (async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${url.replace('https://api.resend.com/domains', '')}`
    calls.push(key)
    const r = routes[key] ?? { status: 500 }
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response
  }) as unknown as typeof fetch
  return { f, calls }
}

const DOMAIN = {
  id: 'd1', name: 'mitienda.com', status: 'pending',
  records: [{ record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=abc', status: 'pending' }],
}

describe('ResendDomainVerifier (cuenta de la tienda)', () => {
  it('encuentra el dominio en la cuenta, pide verificación y devuelve registros + DMARC', async () => {
    const { f, calls } = fakeFetch({
      'GET ': { status: 200, body: { data: [{ id: 'd1', name: 'mitienda.com' }] } },
      'POST /d1/verify': { status: 200, body: {} },
      'GET /d1': { status: 200, body: DOMAIN },
    })
    const c = await new ResendDomainVerifier('re_tienda', f, NOW).check('mitienda.com', { requestVerification: true })
    expect(calls).toEqual(['GET ', 'POST /d1/verify', 'GET /d1'])
    expect(c).toMatchObject({ method: 'provider_api', status: 'pending', domain: 'mitienda.com' })
    expect(c.records.map((r) => r.purpose)).toEqual(['DKIM', 'DMARC'])
  })

  it('dominio ausente → missing con opción de crearlo; create lo agrega', async () => {
    const { f } = fakeFetch({ 'GET ': { status: 200, body: { data: [] } }, 'POST ': { status: 200, body: { ...DOMAIN, status: 'not_started' } } })
    const v = new ResendDomainVerifier('re_tienda', f, NOW)
    expect(await v.check('mitienda.com')).toMatchObject({ status: 'missing', canCreate: true })
    expect(await v.create('mitienda.com')).toMatchObject({ status: 'pending' })
  })

  it('llave solo de envío → unknown (no bloquea); llave inválida → failed', async () => {
    const restricted = fakeFetch({ 'GET ': { status: 401, body: { name: 'restricted_api_key', message: 'This API key is restricted to only send emails' } } })
    expect(await new ResendDomainVerifier('k', restricted.f, NOW).check('mitienda.com')).toMatchObject({ status: 'unknown' })
    const bad = fakeFetch({ 'GET ': { status: 401, body: { message: 'API key is invalid' } } })
    expect(await new ResendDomainVerifier('k', bad.f, NOW).check('mitienda.com')).toMatchObject({ status: 'failed' })
  })

  it('mapea estados', () => {
    expect(mapResendStatus('verified')).toBe('verified')
    expect(mapResendStatus('failed')).toBe('failed')
    expect(mapResendStatus('temporary_failure')).toBe('pending')
    expect(mapResendStatus('not_started')).toBe('pending')
  })
})

// ── DNS (SMTP propio u otros) ───────────────────────────────────────────────
function resolver(map: Record<string, string[] | 'ENOTFOUND' | 'ETIMEOUT'>) {
  return async (name: string) => {
    const v = map[name]
    if (v === 'ENOTFOUND' || v === undefined) throw Object.assign(new Error('nf'), { code: 'ENOTFOUND' })
    if (v === 'ETIMEOUT') throw Object.assign(new Error('to'), { code: 'ETIMEOUT' })
    return v.map((t) => [t])
  }
}

describe('DnsDomainVerifier', () => {
  it('SPF con el mecanismo esperado + DKIM del selector → verified', async () => {
    const v = new DnsDomainVerifier({ dkimSelector: 'mail', spfInclude: 'ip4:203.0.113.10' }, resolver({
      'mitienda.com': ['v=spf1 ip4:203.0.113.10 ~all', 'google-site-verification=x'],
      'mail._domainkey.mitienda.com': ['v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'],
      '_dmarc.mitienda.com': ['v=DMARC1; p=none'],
    }), NOW)
    const c = await v.check('mitienda.com')
    expect(c.status).toBe('verified')
    expect(c.records.map((r) => `${r.purpose}:${r.status}`)).toEqual(['SPF:found', 'DKIM:found', 'DMARC:found'])
  })

  it('falta DKIM o el SPF no incluye el servidor → pending', async () => {
    const v = new DnsDomainVerifier({ dkimSelector: 'mail', spfInclude: 'include:amazonses.com' }, resolver({ 'mitienda.com': ['v=spf1 include:_spf.google.com ~all'] }), NOW)
    const c = await v.check('mitienda.com')
    expect(c.status).toBe('pending')
    expect(c.records[0].status).toBe('mismatch')
    expect(c.records[1].status).toBe('missing')
  })

  it('dos registros SPF → failed', async () => {
    const v = new DnsDomainVerifier({ dkimSelector: 'mail' }, resolver({ 'mitienda.com': ['v=spf1 a ~all', 'v=spf1 mx ~all'] }), NOW)
    expect(await v.check('mitienda.com')).toMatchObject({ status: 'failed' })
  })

  it('sin selector DKIM no se puede completar → unknown (no bloquea)', async () => {
    const v = new DnsDomainVerifier({}, resolver({ 'mitienda.com': ['v=spf1 mx ~all'] }), NOW)
    expect(await v.check('mitienda.com')).toMatchObject({ status: 'unknown' })
  })

  it('error de red del DNS → unknown', async () => {
    const v = new DnsDomainVerifier({ dkimSelector: 'mail' }, resolver({ 'mitienda.com': 'ETIMEOUT' }), NOW)
    expect(await v.check('mitienda.com')).toMatchObject({ status: 'unknown' })
  })
})

describe('utilidades', () => {
  it('senderDomain y política de bloqueo', () => {
    expect(senderDomain('Tienda <Pedidos@MiTienda.com>')).toBe('mitienda.com')
    expect(senderDomain('no-es-correo')).toBeNull()
    expect(blocksActivation('pending')).toBe(true)
    expect(blocksActivation('missing')).toBe(true)
    expect(blocksActivation('unknown')).toBe(false)
    expect(blocksActivation('verified')).toBe(false)
  })
  it('getDomainVerifier: API para Resend, DNS para SMTP', () => {
    expect(getDomainVerifier('resend', { api_key: 're_x' }).method).toBe('provider_api')
    expect(getDomainVerifier('smtp', { host: 'smtp.x.com', dkim_selector: 'mail' }).method).toBe('dns')
  })
})

// ── SMTP ─────────────────────────────────────────────────────────────────────
/** Servidor SMTP falso: responde según el comando recibido. */
function fakeSmtp(opts: { starttls?: boolean; authPlain?: boolean; failRcpt?: boolean } = {}) {
  const written: string[] = []
  const queue: Array<{ code: number; text: string }> = [{ code: 220, text: '220 hola\n' }]
  let secure = false
  const ehlo = () => ({ code: 250, text: `250-smtp.test\n${opts.starttls && !secure ? '250-STARTTLS\n' : ''}250 AUTH ${opts.authPlain ? 'PLAIN LOGIN' : 'LOGIN'}\n` })
  const sock: SmtpSocket = {
    get secure() { return secure },
    write(data) {
      written.push(data)
      const cmd = data.split(' ')[0].trim().toUpperCase()
      if (data.endsWith('\r\n.\r\n')) queue.push({ code: 250, text: '250 queued\n' })
      else if (cmd === 'EHLO') queue.push(ehlo())
      else if (cmd === 'STARTTLS') queue.push({ code: 220, text: '220 go\n' })
      else if (cmd === 'AUTH') queue.push(data.startsWith('AUTH PLAIN') ? { code: 235, text: '235 ok\n' } : { code: 334, text: '334 VXNlcm5hbWU6\n' })
      else if (cmd === 'MAIL') queue.push({ code: 250, text: '250 ok\n' })
      else if (cmd === 'RCPT') queue.push(opts.failRcpt ? { code: 550, text: '550 no such user\n' } : { code: 250, text: '250 ok\n' })
      else if (cmd === 'DATA') queue.push({ code: 354, text: '354 go\n' })
      else if (cmd === 'QUIT') queue.push({ code: 221, text: '221 bye\n' })
      else if (written.length && written[written.length - 2]?.startsWith('AUTH LOGIN')) queue.push({ code: 334, text: '334 UGFzc3dvcmQ6\n' })
      else queue.push({ code: 235, text: '235 ok\n' })
    },
    async read() { return queue.shift() ?? { code: 421, text: '421 closed\n' } },
    async upgrade() { secure = true },
    close() {},
  }
  return { sock, written, connect: async () => sock }
}

const MAIL = { from: 'Mi Tiénda <pedidos@mitienda.com>', to: ['cliente@correo.com'], subject: 'Tu pedido #1 ✓', html: '<p>Hola</p>' }

describe('SMTP', () => {
  it('STARTTLS obligatorio antes de autenticar, AUTH PLAIN y entrega', async () => {
    const s = fakeSmtp({ starttls: true, authPlain: true })
    await sendSmtp({ host: 'smtp.mitienda.com', port: 587, security: 'starttls', username: 'u', password: 'p' }, MAIL, s.connect)
    const cmds = s.written.map((w) => w.split(' ')[0].trim())
    expect(cmds.slice(0, 5)).toEqual(['EHLO', 'STARTTLS', 'EHLO', 'AUTH', 'MAIL'])
    expect(s.written).toContain('RCPT TO:<cliente@correo.com>\r\n')
  })

  it('falla si el servidor no ofrece STARTTLS (no degrada a texto plano)', async () => {
    const s = fakeSmtp({ starttls: false })
    await expect(sendSmtp({ host: 'smtp.x.com', port: 587, security: 'starttls', username: 'u', password: 'p' }, MAIL, s.connect))
      .rejects.toThrow(/STARTTLS/)
  })

  it('error del destinatario se reporta con el código', async () => {
    const s = fakeSmtp({ starttls: true, authPlain: true, failRcpt: true })
    await expect(sendSmtp({ host: 'smtp.x.com', port: 587, security: 'starttls', username: 'u', password: 'p' }, MAIL, s.connect))
      .rejects.toMatchObject({ code: 550 })
  })

  it('verifySmtp autentica sin enviar', async () => {
    const s = fakeSmtp({ starttls: true, authPlain: true })
    await verifySmtp({ host: 'smtp.x.com', port: 587, security: 'starttls', username: 'u', password: 'p' }, s.connect)
    expect(s.written.some((w) => w.startsWith('MAIL'))).toBe(false)
  })

  it('configuración: puertos por defecto y nunca sin cifrado fuera de localhost', () => {
    expect(smtpConfigFromCreds({ host: 'smtp.x.com' })).toMatchObject({ port: 587, security: 'starttls' })
    expect(smtpConfigFromCreds({ host: 'smtp.x.com', security: 'tls' })).toMatchObject({ port: 465 })
    expect(() => smtpConfigFromCreds({ host: 'smtp.x.com', security: 'none' })).toThrow(/localhost/)
    expect(() => smtpConfigFromCreds({})).toThrow(/host/)
  })

  it('MIME: encabezados UTF-8 codificados, sin inyección de cabeceras', () => {
    const mime = buildMime({ ...MAIL, subject: 'Hola\r\nBcc: x@y.com' }, { now: new Date('2026-12-04T10:00:00Z') })
    expect(mime).toMatch(/^From: =\?UTF-8\?B\?.+\?= <pedidos@mitienda\.com>/m)
    expect(mime).not.toMatch(/^Bcc:/m)
    expect(encodeHeader('ASCII')).toBe('ASCII')
  })

  it('getEmailProvider elige SMTP con las credenciales de la instancia', () => {
    const p = getEmailProvider({ provider: 'smtp', apiKey: '', credentials: { host: 'smtp.x.com', port: '465', security: 'tls' } })
    expect(p).toBeInstanceOf(SmtpProvider)
  })
})

// ── Resolución + respaldo de trial ───────────────────────────────────────────
function fakeDb(instance: Record<string, unknown> | null) {
  return {
    from(table: string) {
      const single = async () => ({ data: table === 'integration_instances' ? instance : { store_name: 'Mi Tienda' }, error: null })
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = () => chain
      chain.maybeSingle = single
      chain.single = single
      return chain
    },
  }
}

describe('resolveEmailConfig · ADR-013', () => {
  const env = { ...process.env }
  afterEach(() => { process.env = { ...env }; setPlatformEmailFallbackPolicy(null) })

  it('la cuenta SMTP de la tienda trae sus credenciales completas', async () => {
    const db = fakeDb({ id: 'i1', tenant_id: 't', kind: 'email', provider: 'smtp', enabled: true, is_active: true,
      credentials: { host: 'smtp.mitienda.com', from_email: 'pedidos@mitienda.com', password: 'x' }, settings: {} })
    const ec = await resolveEmailConfig(db as never, 't')
    expect(ec).toMatchObject({ provider: 'smtp', fromEmail: 'pedidos@mitienda.com', source: 'tenant' })
    expect(ec?.credentials?.host).toBe('smtp.mitienda.com')
  })

  it('sin configuración: trial → remitente de la plataforma; no trial o marketing → null', async () => {
    process.env.PLATFORM_EMAIL_API_KEY = 're_send_only'
    process.env.PLATFORM_EMAIL_FROM = 'no-reply@plataforma.test'
    const db = fakeDb(null)
    expect(await resolveEmailConfig(db as never, 't')).toBeNull() // sin política registrada
    setPlatformEmailFallbackPolicy(async (id) => id === 'trial')
    expect(await resolveEmailConfig(db as never, 'trial')).toMatchObject({ source: 'platform', fromEmail: 'no-reply@plataforma.test' })
    expect(await resolveEmailConfig(db as never, 'pagando')).toBeNull()
    expect(await resolveEmailConfig(db as never, 'trial', { purpose: 'marketing' })).toBeNull()
  })

  it('createTrialFallbackPolicy: solo trialing, con caché y fail-closed', async () => {
    let calls = 0
    const f = (async () => { calls++; return { ok: true, json: async () => ({ tenant: { status: 'trialing' } }) } }) as unknown as typeof fetch
    const p = createTrialFallbackPolicy({ baseUrl: 'https://console.test', secret: 's', fetch: f })
    expect(await p('t1')).toBe(true)
    expect(await p('t1')).toBe(true)
    expect(calls).toBe(1)
    const down = createTrialFallbackPolicy({ baseUrl: 'https://console.test', secret: 's', fetch: (async () => { throw new Error('x') }) as unknown as typeof fetch })
    expect(await down('t1')).toBe(false)
    expect(await createTrialFallbackPolicy({ baseUrl: null, secret: 's' })('t1')).toBe(false)
  })
})
