/**
 * HU-117 · Política de segundo factor (2FA) para el panel admin y la consola.
 *
 * El proveedor de identidad (Stack Auth / Hexclave) gestiona el TOTP: el usuario
 * lo activa en su configuración de cuenta y, desde entonces, el login le pide el
 * código. Aquí solo se decide si un usuario PUEDE operar sin haberlo activado.
 *
 * Política por variable (`ADMIN_REQUIRE_2FA` / `CONSOLE_REQUIRE_2FA`):
 *   - `true` | `all`  → todos los usuarios con acceso deben tener 2FA.
 *   - `admins`        → solo los roles administradores (super_admin, admin).
 *   - vacío / otro    → no se exige (por defecto, para no bloquear a nadie antes de activarlo).
 */
export type MfaPolicy = 'all' | 'admins' | 'off'

const ADMIN_ROLES = new Set(['super_admin', 'admin'])

export function parseMfaPolicy(raw: string | undefined | null): MfaPolicy {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === 'true' || v === 'all') return 'all'
  if (v === 'admins') return 'admins'
  return 'off'
}

/** `true` si el usuario debe activar 2FA antes de seguir. PURO. */
export function mfaPending(input: { enrolled: boolean; role?: string | null; policy: MfaPolicy }): boolean {
  if (input.enrolled || input.policy === 'off') return false
  if (input.policy === 'all') return true
  return ADMIN_ROLES.has(String(input.role ?? ''))
}
