/**
 * HU-175 · Verificación del dominio remitente de la tienda (ADR-013).
 *
 * Cada tienda envía con SU propia cuenta o servidor (BYO). Antes de activar su
 * configuración de correo comprobamos que el dominio del remitente esté
 * autenticado, para que los correos no caigan en spam ni fallen en silencio.
 *
 * Dos formas de comprobarlo, detrás de la misma interfaz:
 *  - `provider_api`: el proveedor expone su API de dominios (Resend hoy; SES,
 *    Postmark o SendGrid mañana). Da estado exacto, registros a crear y permite
 *    pedir la verificación o crear el dominio en la cuenta de la tienda.
 *  - `dns`: proveedores sin API de dominios o SMTP propio (Postfix, Mailcow,
 *    SES/Brevo/SendGrid por SMTP…). Se consulta el DNS público: SPF, DKIM (con el
 *    selector que indique la tienda) y DMARC.
 *
 * Hacia afuera solo salen estados y registros DNS (nunca credenciales).
 */

export type DomainCheckStatus =
  /** Autenticado: se puede enviar. */
  | 'verified'
  /** Registrado pero el proveedor/DNS aún no lo confirma. */
  | 'pending'
  /** El proveedor o el DNS dicen que la configuración es incorrecta. */
  | 'failed'
  /** El dominio no existe en la cuenta del proveedor (se puede crear). */
  | 'missing'
  /** No se pudo determinar (llave solo de envío, proveedor caído…). No bloquea. */
  | 'unknown'

export interface DnsRecordCheck {
  /** Propósito: SPF, DKIM, MX (return-path), DMARC. */
  purpose: string
  type: string
  name: string
  /** Valor esperado (o pista) a publicar. */
  value: string
  priority?: number
  /** found | missing | mismatch | pending | verified (según la fuente). */
  status?: string
  /** `true` = recomendado, no requerido para enviar. */
  recommended?: boolean
}

export interface DomainCheck {
  domain: string
  method: 'provider_api' | 'dns'
  status: DomainCheckStatus
  records: DnsRecordCheck[]
  /** El proveedor permite crear el dominio desde aquí. */
  canCreate?: boolean
  /** Motivo legible cuando el estado es unknown/failed. */
  detail?: string
  checkedAt: string
}

export interface EmailDomainVerifier {
  readonly method: DomainCheck['method']
  /** Consulta el estado. `requestVerification` pide al proveedor revalidar el DNS. */
  check(domain: string, opts?: { requestVerification?: boolean }): Promise<DomainCheck>
  /** Crea el dominio en la cuenta del proveedor (si lo soporta). */
  create?(domain: string): Promise<DomainCheck>
}

/** DMARC recomendado (pocos proveedores lo crean o lo exigen). */
export function dmarcRecord(domain: string, status?: string): DnsRecordCheck {
  return { purpose: 'DMARC', type: 'TXT', name: `_dmarc.${domain}`, value: 'v=DMARC1; p=none;', recommended: true, ...(status ? { status } : {}) }
}

/** Dominio del remitente (`Tienda <pedidos@mitienda.com>` → `mitienda.com`). */
export function senderDomain(fromEmail: string | null | undefined): string | null {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})>?\s*$/i.exec(String(fromEmail ?? '').trim())
  return m ? m[1].toLowerCase() : null
}

/** ¿Este estado impide activar la configuración? (unknown nunca bloquea). */
export function blocksActivation(status: DomainCheckStatus): boolean {
  return status === 'pending' || status === 'failed' || status === 'missing'
}

// ── Resend (API de dominios) ─────────────────────────────────────────────────

type Fetch = typeof fetch
interface ResendRecord { record?: string; name?: string; type?: string; value?: string; priority?: number; status?: string }
interface ResendDomain { id?: string; name?: string; status?: string; records?: ResendRecord[] }

/** not_started/pending/temporary_failure → pending · verified · failed. */
export function mapResendStatus(raw: unknown): DomainCheckStatus {
  if (raw === 'verified') return 'verified'
  if (raw === 'failed') return 'failed'
  return 'pending'
}

export class ResendDomainVerifier implements EmailDomainVerifier {
  readonly method = 'provider_api' as const
  private readonly base = 'https://api.resend.com/domains'

  constructor(private readonly apiKey: string, private readonly doFetch: Fetch = fetch, private readonly now: () => Date = () => new Date()) {}

  private async call(path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
    const res = await this.doFetch(`${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
    })
    const body = await res.json().catch(() => null)
    return { status: res.status, body }
  }

  private result(domain: string, status: DomainCheckStatus, extra: Partial<DomainCheck> = {}): DomainCheck {
    return { domain, method: this.method, status, records: [], checkedAt: this.now().toISOString(), ...extra }
  }

  private fromResend(domain: string, d: ResendDomain): DomainCheck {
    const records: DnsRecordCheck[] = (d.records ?? []).map((r) => ({
      purpose: r.record ?? r.type ?? 'DNS', type: r.type ?? 'TXT', name: r.name ?? '', value: r.value ?? '',
      ...(r.priority !== undefined ? { priority: r.priority } : {}), ...(r.status ? { status: r.status } : {}),
    }))
    return this.result(domain, mapResendStatus(d.status), { records: [...records, dmarcRecord(domain)] })
  }

  private restricted(status: number, body: unknown): boolean {
    return (status === 401 || status === 403) && /restricted|permission|sending/i.test(JSON.stringify(body ?? ''))
  }

  private async find(domain: string): Promise<{ id: string } | DomainCheck | null> {
    const list = await this.call('')
    if (this.restricted(list.status, list.body)) {
      return this.result(domain, 'unknown', { detail: 'La API key solo permite enviar: verifica el dominio en el panel de Resend.' })
    }
    if (list.status === 401 || list.status === 403) return this.result(domain, 'failed', { detail: 'La API key no es válida.' })
    if (list.status >= 400) return this.result(domain, 'unknown', { detail: 'No se pudo consultar Resend.' })
    const data = ((list.body as { data?: ResendDomain[] } | null)?.data ?? [])
    const hit = data.find((d) => (d.name ?? '').toLowerCase() === domain)
    return hit?.id ? { id: hit.id } : null
  }

  async check(domain: string, opts: { requestVerification?: boolean } = {}): Promise<DomainCheck> {
    try {
      const found = await this.find(domain)
      if (!found) return this.result(domain, 'missing', { canCreate: true, detail: 'El dominio no está en tu cuenta de Resend.' })
      if (!('id' in found)) return found
      const id = encodeURIComponent(found.id)
      if (opts.requestVerification) await this.call(`/${id}/verify`, { method: 'POST' })
      const got = await this.call(`/${id}`)
      if (got.status >= 400) return this.result(domain, 'unknown', { detail: 'No se pudo consultar Resend.' })
      return this.fromResend(domain, got.body as ResendDomain)
    } catch {
      return this.result(domain, 'unknown', { detail: 'No se pudo contactar a Resend.' })
    }
  }

  async create(domain: string): Promise<DomainCheck> {
    try {
      const r = await this.call('', { method: 'POST', body: JSON.stringify({ name: domain }) })
      if (this.restricted(r.status, r.body)) return this.result(domain, 'unknown', { detail: 'La API key solo permite enviar: crea el dominio en el panel de Resend.' })
      if (r.status >= 400) return this.check(domain) // p. ej. ya existía
      return this.fromResend(domain, r.body as ResendDomain)
    } catch {
      return this.result(domain, 'unknown', { detail: 'No se pudo contactar a Resend.' })
    }
  }
}

// ── DNS público (SMTP propio o proveedores sin API de dominios) ──────────────

/** `resolveTxt` de node:dns/promises (inyectable en pruebas). */
export type TxtResolver = (name: string) => Promise<string[][]>

export interface DnsVerifierOptions {
  /** Selector DKIM que firma el servidor (p. ej. `mail`, `s1`, `default`). */
  dkimSelector?: string | null
  /** Mecanismo que el SPF debe incluir (p. ej. `include:amazonses.com` o `ip4:203.0.113.10`). */
  spfInclude?: string | null
}

const flat = (txt: string[][]) => txt.map((parts) => parts.join(''))

async function safeTxt(resolve: TxtResolver, name: string): Promise<string[] | null> {
  try {
    return flat(await resolve(name))
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN') return []
    return null // error de red: indeterminado
  }
}

export class DnsDomainVerifier implements EmailDomainVerifier {
  readonly method = 'dns' as const

  constructor(
    private readonly opts: DnsVerifierOptions = {},
    private readonly resolveTxt: TxtResolver = defaultResolveTxt,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async check(domain: string): Promise<DomainCheck> {
    const selector = this.opts.dkimSelector?.trim().toLowerCase() || null
    const include = this.opts.spfInclude?.trim() || null
    const [spfTxt, dmarcTxt, dkimTxt] = await Promise.all([
      safeTxt(this.resolveTxt, domain),
      safeTxt(this.resolveTxt, `_dmarc.${domain}`),
      selector ? safeTxt(this.resolveTxt, `${selector}._domainkey.${domain}`) : Promise.resolve([] as string[]),
    ])
    const checkedAt = this.now().toISOString()
    if (spfTxt === null || dmarcTxt === null || dkimTxt === null) {
      return { domain, method: this.method, status: 'unknown', records: [], detail: 'No se pudo consultar el DNS. Intenta de nuevo.', checkedAt }
    }

    const spf = spfTxt.filter((t) => /^v=spf1\b/i.test(t))
    const spfOk = spf.length === 1 && (!include || spf[0].toLowerCase().includes(include.toLowerCase()))
    const spfStatus = spf.length === 0 ? 'missing' : spf.length > 1 ? 'mismatch' : spfOk ? 'found' : 'mismatch'
    const dkimOk = selector ? dkimTxt.some((t) => /(^|;)\s*p=[A-Za-z0-9+/=]{20,}/.test(t)) : false
    const dmarcOk = dmarcTxt.some((t) => /^v=DMARC1\b/i.test(t))

    const records: DnsRecordCheck[] = [
      { purpose: 'SPF', type: 'TXT', name: domain, value: include ? `v=spf1 ${include} ~all` : 'v=spf1 <mecanismos de tu servidor> ~all', status: spfStatus },
      selector
        ? { purpose: 'DKIM', type: 'TXT', name: `${selector}._domainkey.${domain}`, value: 'v=DKIM1; k=rsa; p=<llave pública de tu servidor>', status: dkimOk ? 'found' : 'missing' }
        : { purpose: 'DKIM', type: 'TXT', name: `<selector>._domainkey.${domain}`, value: 'Indica el selector DKIM de tu servidor para comprobarlo', status: 'missing' },
      dmarcRecord(domain, dmarcOk ? 'found' : 'missing'),
    ]
    let status: DomainCheckStatus
    let detail: string | undefined
    if (spfOk && dkimOk) status = 'verified'
    else if (spf.length > 1) { status = 'failed'; detail = 'Hay más de un registro SPF: debe existir uno solo.' }
    else if (!selector && spfOk) { status = 'unknown'; detail = 'SPF correcto. Indica el selector DKIM para completar la verificación.' }
    else status = 'pending'
    return { domain, method: this.method, status, records, checkedAt, ...(detail ? { detail } : {}) }
  }
}

const defaultResolveTxt: TxtResolver = async (name) => {
  const dns = await import('node:dns/promises')
  return dns.resolveTxt(name)
}

/** Verificador según el proveedor de la configuración de correo de la tienda. */
export function getDomainVerifier(provider: string | null | undefined, creds: Record<string, string | undefined>): EmailDomainVerifier {
  if ((provider ?? 'resend') === 'resend' && creds.api_key) return new ResendDomainVerifier(creds.api_key)
  return new DnsDomainVerifier({ dkimSelector: creds.dkim_selector, spfInclude: creds.spf_include })
}
