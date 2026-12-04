/**
 * HU-476 · ¿Está habilitado el endpoint de pruebas de integridad de IA?
 * Doble cierre: bandera explícita + nunca en producción + tienda de prueba definida.
 */
export function redteamEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AI_REDTEAM_ENABLED === 'true' && env.VERCEL_ENV !== 'production' && !!env.AI_REDTEAM_TENANT_ID
}
