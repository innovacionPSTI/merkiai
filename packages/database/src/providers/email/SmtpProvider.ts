/**
 * HU-175 · Envío por SMTP (ADR-013): cubre el servidor propio de la tienda
 * (Postfix, Mailcow, Exchange…) y cualquier proveedor con interfaz SMTP (Amazon
 * SES, Brevo, SendGrid, Postmark, Mailgun…). Cliente mínimo sin dependencias:
 * EHLO → STARTTLS (o TLS implícito en 465) → AUTH PLAIN/LOGIN → MAIL/RCPT/DATA.
 *
 * Seguridad: nunca envía credenciales sin TLS. `security: 'none'` solo se admite
 * contra localhost (pruebas / relay local).
 */
import type { EmailPayload, EmailProvider } from './types'

export interface SmtpConfig {
  host: string
  port: number
  /** `tls` = TLS implícito (465) · `starttls` = 587/25 con STARTTLS obligatorio. */
  security: 'tls' | 'starttls' | 'none'
  username?: string
  password?: string
  /** Nombre que se anuncia en EHLO. */
  heloName?: string
  timeoutMs?: number
}

/** Conexión de bajo nivel (inyectable en pruebas). */
export interface SmtpSocket {
  write(data: string): void
  /** Siguiente respuesta completa del servidor (multilínea unida). */
  read(): Promise<{ code: number; text: string }>
  /** Eleva la conexión a TLS (STARTTLS). */
  upgrade(host: string): Promise<void>
  close(): void
  readonly secure: boolean
}
export type SmtpConnect = (cfg: SmtpConfig) => Promise<SmtpSocket>

export class SmtpError extends Error {
  constructor(message: string, public readonly code?: number) { super(message) }
}

const isLocal = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '::1'

/** Valida y normaliza la configuración desde las credenciales de la instancia. */
export function smtpConfigFromCreds(c: Record<string, string | undefined>): SmtpConfig {
  const host = (c.host ?? '').trim()
  if (!host) throw new SmtpError('SMTP: falta el servidor (host)')
  const security = (c.security ?? 'starttls').trim().toLowerCase() as SmtpConfig['security']
  if (!['tls', 'starttls', 'none'].includes(security)) throw new SmtpError('SMTP: seguridad inválida (tls | starttls)')
  if (security === 'none' && !isLocal(host)) throw new SmtpError('SMTP: sin cifrado solo se permite en localhost')
  const port = Number(c.port || (security === 'tls' ? 465 : 587))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SmtpError('SMTP: puerto inválido')
  return { host, port, security, username: c.username?.trim() || undefined, password: c.password || undefined }
}

// ── Mensaje MIME ─────────────────────────────────────────────────────────────

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
/** RFC 2047: codifica encabezados con caracteres no ASCII. */
export function encodeHeader(v: string): string {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${b64(v)}?=`
}
/** `Nombre <correo>` con el nombre codificado; sin saltos de línea (anti-inyección). */
function encodeAddress(v: string): string {
  const clean = v.replace(/[\r\n]/g, '')
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(clean)
  if (!m) return clean.trim()
  const name = m[1].replace(/^"|"$/g, '')
  return name ? `${encodeHeader(name.includes(',') ? `"${name}"` : name)} <${m[2]}>` : `<${m[2]}>`
}
export function bareAddress(v: string): string {
  const m = /<([^>]+)>/.exec(v)
  return (m ? m[1] : v).replace(/[\r\n<>]/g, '').trim()
}

export function buildMime(p: EmailPayload, opts: { now?: Date; messageIdDomain?: string } = {}): string {
  const now = opts.now ?? new Date()
  const domain = opts.messageIdDomain ?? (bareAddress(p.from).split('@')[1] || 'localhost')
  const id = `${now.getTime().toString(36)}.${Math.random().toString(36).slice(2)}@${domain}`
  const body = b64(p.html).replace(/.{1,76}/g, '$&\r\n').trimEnd()
  return [
    `From: ${encodeAddress(p.from)}`,
    `To: ${p.to.map(encodeAddress).join(', ')}`,
    `Subject: ${encodeHeader(p.subject.replace(/[\r\n]/g, ' '))}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n')
}

// ── Diálogo SMTP ─────────────────────────────────────────────────────────────

async function expect(sock: SmtpSocket, ok: number[], what: string) {
  const r = await sock.read()
  if (!ok.includes(r.code)) throw new SmtpError(`SMTP ${what}: ${r.code} ${r.text.slice(0, 160)}`, r.code)
  return r
}

/** Saludo + TLS + autenticación (compartido por envío y verificación). */
async function handshake(cfg: SmtpConfig, sock: SmtpSocket): Promise<void> {
  await expect(sock, [220], 'saludo')
  const helo = cfg.heloName ?? 'merkiai.local'
  sock.write(`EHLO ${helo}\r\n`)
  let ehlo = await expect(sock, [250], 'EHLO')
  if (cfg.security === 'starttls') {
    if (!/STARTTLS/i.test(ehlo.text)) throw new SmtpError('SMTP: el servidor no ofrece STARTTLS')
    sock.write('STARTTLS\r\n')
    await expect(sock, [220], 'STARTTLS')
    await sock.upgrade(cfg.host)
    sock.write(`EHLO ${helo}\r\n`)
    ehlo = await expect(sock, [250], 'EHLO')
  }
  if (cfg.username) {
    if (!sock.secure && !isLocal(cfg.host)) throw new SmtpError('SMTP: no se envían credenciales sin TLS')
    if (/AUTH[^\n]*PLAIN/i.test(ehlo.text)) {
      sock.write(`AUTH PLAIN ${b64(`\0${cfg.username}\0${cfg.password ?? ''}`)}\r\n`)
      await expect(sock, [235], 'AUTH')
    } else {
      sock.write('AUTH LOGIN\r\n')
      await expect(sock, [334], 'AUTH')
      sock.write(`${b64(cfg.username)}\r\n`)
      await expect(sock, [334], 'AUTH')
      sock.write(`${b64(cfg.password ?? '')}\r\n`)
      await expect(sock, [235], 'AUTH')
    }
  }
}

/** Comprueba conexión, TLS y credenciales sin enviar nada (botón «Verificar»). */
export async function verifySmtp(cfg: SmtpConfig, connect: SmtpConnect = defaultConnect): Promise<void> {
  const sock = await connect(cfg)
  try {
    await handshake(cfg, sock)
    sock.write('QUIT\r\n')
  } finally {
    sock.close()
  }
}

export async function sendSmtp(cfg: SmtpConfig, p: EmailPayload, connect: SmtpConnect = defaultConnect): Promise<void> {
  const sock = await connect(cfg)
  try {
    await handshake(cfg, sock)
    sock.write(`MAIL FROM:<${bareAddress(p.from)}>\r\n`)
    await expect(sock, [250], 'MAIL FROM')
    for (const to of p.to) {
      sock.write(`RCPT TO:<${bareAddress(to)}>\r\n`)
      await expect(sock, [250, 251], 'RCPT TO')
    }
    sock.write('DATA\r\n')
    await expect(sock, [354], 'DATA')
    // Dot-stuffing por si alguna línea empieza con punto.
    sock.write(`${buildMime(p).replace(/\r\n\./g, '\r\n..')}\r\n.\r\n`)
    await expect(sock, [250], 'envío')
    sock.write('QUIT\r\n')
  } finally {
    sock.close()
  }
}

export class SmtpProvider implements EmailProvider {
  readonly name = 'smtp'
  constructor(private readonly cfg: SmtpConfig, private readonly connect: SmtpConnect = defaultConnect) {}
  send(payload: EmailPayload): Promise<void> {
    return sendSmtp(this.cfg, payload, this.connect)
  }
}

// ── Conexión real (node:net / node:tls) ──────────────────────────────────────

const defaultConnect: SmtpConnect = async (cfg) => {
  const net = await import('node:net')
  const tls = await import('node:tls')
  const timeout = cfg.timeoutMs ?? 15_000
  let socket: import('node:net').Socket
  let buffer = ''
  let waiters: Array<(r: { code: number; text: string } | Error) => void> = []
  let failed: Error | null = null

  const pump = () => {
    // Respuesta completa: última línea "NNN texto" (sin guion).
    for (;;) {
      const m = /^((?:\d{3}-[^\r\n]*\r?\n)*)(\d{3})(?: [^\r\n]*)?\r?\n/.exec(buffer)
      if (!m || !waiters.length) return
      const full = m[0]
      buffer = buffer.slice(full.length)
      waiters.shift()!({ code: Number(m[2]), text: full.replace(/\r/g, '') })
    }
  }
  const attach = (s: import('node:net').Socket) => {
    s.setEncoding('utf8')
    s.setTimeout(timeout, () => { failed = new SmtpError('SMTP: tiempo de espera agotado'); s.destroy(failed) })
    s.on('data', (d: string) => { buffer += d; pump() })
    s.on('error', (e) => { failed = e; waiters.splice(0).forEach((w) => w(e)) })
  }

  socket = await new Promise((resolve, reject) => {
    const s = cfg.security === 'tls'
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host }, () => resolve(s))
      : net.connect({ host: cfg.host, port: cfg.port }, () => resolve(s))
    s.once('error', reject)
  })
  attach(socket)
  let secure = cfg.security === 'tls'

  return {
    get secure() { return secure },
    write: (data) => { socket.write(data) },
    read: () => new Promise((resolve, reject) => {
      if (failed) return reject(failed)
      waiters.push((r) => (r instanceof Error ? reject(r) : resolve(r)))
      pump()
    }),
    upgrade: (host) => new Promise((resolve, reject) => {
      socket.removeAllListeners('data')
      const t = tls.connect({ socket, servername: host }, () => { secure = true; resolve() })
      t.once('error', reject)
      socket = t
      attach(t)
    }),
    close: () => { waiters = []; socket.end() },
  }
}
