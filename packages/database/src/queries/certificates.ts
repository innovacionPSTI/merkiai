/**
 * E21 · HU-323 · Certificados digitales con verificación pública.
 *
 * Cada certificado tiene un CÓDIGO público (para /verificar/<código>) y una
 * HUELLA SHA-256 de su contenido: si alguien altera un PDF, el contenido ya no
 * coincide con lo registrado. La página pública muestra solo lo necesario para
 * validar (titular, título, fecha, entidad, vigencia) y enmascara el documento.
 * Se emiten al llegar un trámite a su estado de certificado (HU-322) o a mano.
 * Revocar no borra: deja fecha y motivo (auditado por el llamador).
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../client'
import type { RequestRecord, RequestType } from './requests'
import { renderCertificatePdf } from '../lib/certificate-pdf'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

export interface Certificate {
  id: number; code: string; contentHash: string; requestId: number | null
  holderName: string; holderDocument: string | null; title: string; body: string | null
  signerName: string | null; signerRole: string | null; issuedAt: string; issuedBy: string | null
  revokedAt: string | null; revokedReason: string | null
}

export interface CertificateInput {
  holderName: string; holderDocument?: string | null; title: string; body?: string | null
  signerName?: string | null; signerRole?: string | null; requestId?: number | null
}

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ' // sin 0/O/1/I/L

// ── Puras ─────────────────────────────────────────────────────────────────────

/** Código público legible: XXXX-XXXX-XX (≈ 50 bits). PURO (salvo azar). */
export function newCertificateCode(rand = randomBytes(10)): string {
  const chars = [...rand].map((b) => ALPHABET[b % ALPHABET.length]).join('')
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 10)}`
}

export function isCertificateCode(code: string): boolean {
  return /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{2}$/.test(code)
}

/** Huella del contenido certificado. PURO. */
export function certificateHash(tenantId: string, code: string, c: CertificateInput, issuedAt: string): string {
  const canonical = JSON.stringify([tenantId, code, c.holderName, c.holderDocument ?? null, c.title, c.body ?? null, c.signerName ?? null, c.signerRole ?? null, issuedAt])
  return createHash('sha256').update(canonical).digest('hex')
}

/** Enmascara el documento para la vista pública: «•••• 5678». PURO. */
export function maskDocument(doc: string | null | undefined): string | null {
  if (!doc) return null
  const clean = doc.replace(/[^0-9A-Za-z]/g, '')
  return clean.length <= 4 ? '••••' : `•••• ${clean.slice(-4)}`
}

/** Reemplaza {nombre}, {documento}, {tramite}, {fecha} en el texto. PURO. */
export function fillTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m))
}

/** Titular a partir de los datos del trámite (por etiqueta). PURO. */
export function holderFromRequest(r: Pick<RequestRecord, 'applicantName' | 'data'>): { name: string; document: string | null } {
  const find = (re: RegExp) => r.data.find((e) => re.test(e.label))?.value?.trim() || null
  return {
    name: r.applicantName?.trim() || find(/nombre/i) || 'Titular',
    document: find(/documento|c[ée]dula|identificaci[oó]n|\bdni\b|\bcc\b/i),
  }
}

function model(r: Row): Certificate {
  return {
    id: r.id, code: r.code, contentHash: r.content_hash, requestId: r.request_id ?? null, holderName: r.holder_name, holderDocument: r.holder_document ?? null,
    title: r.title, body: r.body ?? null, signerName: r.signer_name ?? null, signerRole: r.signer_role ?? null, issuedAt: r.issued_at,
    issuedBy: r.issued_by ?? null, revokedAt: r.revoked_at ?? null, revokedReason: r.revoked_reason ?? null,
  }
}

// ── Datos ─────────────────────────────────────────────────────────────────────

export async function issueCertificate(db: Db, tenantId: string, input: CertificateInput, actor?: string | null): Promise<Certificate> {
  const issuedAt = new Date().toISOString()
  for (let i = 0; i < 3; i++) {
    const code = newCertificateCode()
    const { data, error } = await t(db).from('certificates').insert({
      tenant_id: tenantId, code, content_hash: certificateHash(tenantId, code, input, issuedAt), request_id: input.requestId ?? null,
      holder_name: input.holderName.slice(0, 200), holder_document: input.holderDocument ?? null, title: input.title.slice(0, 200),
      body: input.body ?? null, signer_name: input.signerName ?? null, signer_role: input.signerRole ?? null, issued_at: issuedAt, issued_by: actor ?? null,
    }).select('*').single()
    if (!error) return model(data)
    if (!/duplicate|unique/i.test(error.message)) throw error
  }
  throw new Error('No se pudo generar un código único')
}

/** Emite (una sola vez) el certificado de un trámite que llegó a su estado de certificado. */
export async function issueCertificateForRequest(db: Db, tenantId: string, request: RequestRecord, type: RequestType, actor?: string | null): Promise<Certificate> {
  const { data: existing } = await t(db).from('certificates').select('*').eq('request_id', request.id).is('revoked_at', null).maybeSingle()
  if (existing) return model(existing)
  const holder = holderFromRequest(request)
  const tpl = type.certificateTemplate ?? {}
  const vars = { nombre: holder.name, documento: holder.document ?? '', tramite: type.name, fecha: new Date().toLocaleDateString('es-CO') }
  return issueCertificate(db, tenantId, {
    requestId: request.id, holderName: holder.name, holderDocument: holder.document,
    title: fillTemplate(tpl.title || type.name, vars),
    body: tpl.body ? fillTemplate(tpl.body, vars) : `Por haber completado satisfactoriamente el proceso de ${type.name}.`,
    signerName: tpl.signerName ?? null, signerRole: tpl.signerRole ?? null,
  }, actor)
}

export async function listCertificates(db: Db, opts: { q?: string; limit?: number } = {}): Promise<{ rows: Certificate[]; supported: boolean }> {
  let q = t(db).from('certificates').select('*').order('issued_at', { ascending: false }).limit(Math.min(500, opts.limit ?? 100))
  const term = (opts.q ?? '').replace(/[%,()]/g, '').trim()
  if (term) q = q.or(`code.ilike.%${term}%,holder_name.ilike.%${term}%,title.ilike.%${term}%`)
  const { data, error } = await q
  return error ? { rows: [], supported: false } : { rows: ((data ?? []) as Row[]).map(model), supported: true }
}

export async function getCertificate(db: Db, by: { id?: number; code?: string }): Promise<Certificate | null> {
  let q = t(db).from('certificates').select('*')
  q = by.id ? q.eq('id', by.id) : q.eq('code', by.code)
  const { data } = await q.maybeSingle()
  return data ? model(data) : null
}

export async function revokeCertificate(db: Db, id: number, reason: string): Promise<boolean> {
  const { data } = await t(db).from('certificates').update({ revoked_at: new Date().toISOString(), revoked_reason: reason.slice(0, 300) || 'Revocado' })
    .eq('id', id).is('revoked_at', null).select('id')
  return Array.isArray(data) && data.length > 0
}

/** ¿El contenido registrado sigue íntegro? (recalcula la huella). */
export function verifyCertificateIntegrity(tenantId: string, c: Certificate): boolean {
  return certificateHash(tenantId, c.code, c, c.issuedAt) === c.contentHash
}

/** Vista pública mínima para /verificar/<código>. */
export async function getPublicCertificate(db: Db, tenantId: string, code: string): Promise<{
  code: string; holderName: string; holderDocument: string | null; title: string; issuedAt: string; valid: boolean; revoked: boolean; revokedAt: string | null
} | null> {
  if (!isCertificateCode(code)) return null
  const c = await getCertificate(db, { code })
  if (!c) return null
  const intact = verifyCertificateIntegrity(tenantId, c)
  return {
    code: c.code, holderName: c.holderName, holderDocument: maskDocument(c.holderDocument), title: c.title, issuedAt: c.issuedAt,
    valid: intact && !c.revokedAt, revoked: !!c.revokedAt, revokedAt: c.revokedAt,
  }
}

export function certificatePdf(c: Certificate, entityName: string, verifyBaseUrl: string): Uint8Array {
  return renderCertificatePdf({
    entityName, title: c.title, holderName: c.holderName,
    holderDocument: c.holderDocument ? `Documento ${c.holderDocument}` : null, body: c.body, issuedAt: c.issuedAt,
    signerName: c.signerName, signerRole: c.signerRole, code: c.code, verifyUrl: `${verifyBaseUrl.replace(/\/$/, '')}/verificar/${c.code}`,
  })
}
