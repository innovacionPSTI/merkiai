/**
 * HU-161 · Lista de supresión aplicada a TODO envío de correo.
 *
 * `resolveEmailConfig` engancha a las credenciales de la configuración resuelta
 * un gancho de supresión (propiedad no enumerable con un Symbol): así viaja por
 * todas las rutas que construyen su `EmailConfig` copiando `ec.credentials`, sin
 * tocar cada llamador, y nunca aparece al serializar o registrar las credenciales.
 * `sendEmail` lo consulta antes de enviar y, ante un rechazo permanente del
 * servidor SMTP, registra la dirección.
 */
export interface SuppressionHook {
  /** Direcciones (en minúsculas) de la lista que están suprimidas. */
  check: (emails: string[]) => Promise<Set<string>>
  /** Registra un rebote duro detectado al enviar. Nunca lanza. */
  add: (email: string, detail: string) => Promise<void>
}

const HOOK = Symbol.for('merkiai.emailSuppression')

/** Credenciales con el gancho adjunto (crea el objeto si no había). */
export function withSuppressionHook<T extends Record<string, unknown>>(creds: T | null | undefined, hook: SuppressionHook): T {
  const target = (creds ?? {}) as T
  Object.defineProperty(target, HOOK, { value: hook, enumerable: false, configurable: true, writable: false })
  return target
}

export function suppressionHookOf(creds: unknown): SuppressionHook | null {
  if (!creds || typeof creds !== 'object') return null
  return ((creds as Record<symbol, unknown>)[HOOK] as SuppressionHook | undefined) ?? null
}

/** Normaliza una dirección para la lista (null si no parece un correo). PURA. */
export function normalizeSuppressedEmail(v: unknown): string | null {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 320 ? e : null
}

/** Dirección de un destinatario «Nombre <correo>» o «correo». PURA. */
export function addressOf(to: string): string {
  const m = /<([^>]+)>/.exec(to)
  return (m ? m[1] : to).trim().toLowerCase()
}

/** ¿El código SMTP es un rechazo permanente del destinatario (buzón inexistente)? PURA. */
export const isPermanentRecipientFailure = (code: number | undefined): boolean => code === 550 || code === 551 || code === 553

/**
 * Evento del webhook de Resend → acción sobre la lista. Solo rebotes PERMANENTES
 * y quejas suprimen (los temporales se reintentan). PURA.
 */
export function suppressionFromResendEvent(evt: unknown): { emails: string[]; reason: 'bounce' | 'complaint'; detail: string } | null {
  const e = (evt ?? {}) as { type?: string; data?: { to?: unknown; bounce?: { type?: string; subType?: string; message?: string } } }
  const to = (Array.isArray(e.data?.to) ? e.data!.to : typeof e.data?.to === 'string' ? [e.data!.to] : [])
    .map((x) => normalizeSuppressedEmail(addressOf(String(x)))).filter((x): x is string => !!x)
  if (!to.length) return null
  if (e.type === 'email.complained') return { emails: to, reason: 'complaint', detail: 'Queja (marcado como spam)' }
  if (e.type === 'email.bounced') {
    const kind = (e.data?.bounce?.type ?? '').toLowerCase()
    if (kind && kind !== 'permanent' && kind !== 'hard') return null
    return { emails: to, reason: 'bounce', detail: [e.data?.bounce?.subType, e.data?.bounce?.message].filter(Boolean).join(' · ').slice(0, 300) || 'Rebote permanente' }
  }
  return null
}
