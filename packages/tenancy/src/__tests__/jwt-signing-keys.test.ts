/**
 * HU-446 · Firma de tokens de tenant con JWT Signing Keys (ES256/RS256 + kid)
 * y compatibilidad con el Legacy JWT secret (HS256).
 */
import { generateKeyPair, exportJWK, decodeProtectedHeader, jwtVerify, type JWK } from 'jose'
import { mintTenantJwt, verifyTenantJwt, tenantSigningKeyFromEnv, isJwkMaterial } from '../jwt'

const TENANT = '11111111-1111-1111-1111-111111111111'

async function ecJwk(kid?: string): Promise<{ priv: JWK; pub: JWK }> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  const priv = await exportJWK(privateKey)
  const pub = await exportJWK(publicKey)
  if (kid) { priv.kid = kid; pub.kid = kid }
  return { priv, pub }
}

describe('HU-446 · firma asimétrica', () => {
  it('AC-1: firma ES256 con kid y la parte pública la verifica (como Supabase por JWKS)', async () => {
    const { priv, pub } = await ecJwk('merkiai-test-1')
    const token = await mintTenantJwt({ userId: 'u1', tenantId: TENANT, secret: JSON.stringify(priv), claims: { is_admin: true } })
    const h = decodeProtectedHeader(token)
    expect(h.alg).toBe('ES256')
    expect(h.kid).toBe('merkiai-test-1')
    const { importJWK } = await import('jose')
    const { payload } = await jwtVerify(token, await importJWK(pub, 'ES256'))
    expect(payload.tenant_id).toBe(TENANT)
    expect(payload.role).toBe('authenticated')
    expect(payload.is_admin).toBe(true)
    expect(payload.aud).toBe('authenticated')
  })

  it('verifyTenantJwt acepta el token ES256 propio y rechaza otro kid', async () => {
    const a = await ecJwk('k-a')
    const token = await mintTenantJwt({ userId: 'u1', tenantId: TENANT, secret: JSON.stringify(a.priv) })
    await expect(verifyTenantJwt(token, JSON.stringify(a.priv))).resolves.toMatchObject({ tenant_id: TENANT })
    const otro = { ...a.priv, kid: 'k-b' }
    await expect(verifyTenantJwt(token, JSON.stringify(otro))).rejects.toThrow(/kid distinto/)
  })

  it('RS256 también es aceptado', async () => {
    const { privateKey } = await generateKeyPair('RS256', { extractable: true })
    const priv = { ...(await exportJWK(privateKey)), kid: 'rsa-1' }
    const token = await mintTenantJwt({ userId: 'u1', tenantId: TENANT, secret: JSON.stringify(priv) })
    expect(decodeProtectedHeader(token)).toMatchObject({ alg: 'RS256', kid: 'rsa-1' })
  })

  it('fail-closed: JWK público, sin kid, curva no soportada o JSON inválido', async () => {
    const { priv, pub } = await ecJwk('k')
    const mint = (secret: string) => mintTenantJwt({ userId: 'u', tenantId: TENANT, secret })
    await expect(mint(JSON.stringify(pub))).rejects.toThrow(/PRIVADA/)
    const { kid: _k, ...sinKid } = priv
    void _k
    await expect(mint(JSON.stringify(sinKid))).rejects.toThrow(/kid/)
    await expect(mint(JSON.stringify({ ...priv, crv: 'P-384' }))).rejects.toThrow(/P-256/)
    await expect(mint('{no-es-json')).rejects.toThrow(/JWK JSON válido/)
    await expect(mint('')).rejects.toThrow(/vacía/)
  })
})

describe('HU-446 · compatibilidad y sin mezcla', () => {
  it('AC-2: con un secreto plano sigue firmando HS256 sin kid', async () => {
    const token = await mintTenantJwt({ userId: 'u', tenantId: TENANT, secret: 'legacy-secret-de-prueba-123456789012' })
    const h = decodeProtectedHeader(token)
    expect(h.alg).toBe('HS256')
    expect(h.kid).toBeUndefined()
    await expect(verifyTenantJwt(token, 'legacy-secret-de-prueba-123456789012')).resolves.toMatchObject({ tenant_id: TENANT })
  })

  it('no hay confusión de algoritmos: un token HS256 no pasa con la llave asimétrica y viceversa', async () => {
    const { priv } = await ecJwk('k1')
    const hs = await mintTenantJwt({ userId: 'u', tenantId: TENANT, secret: 'legacy-secret-de-prueba-123456789012' })
    await expect(verifyTenantJwt(hs, JSON.stringify(priv))).rejects.toThrow()
    const es = await mintTenantJwt({ userId: 'u', tenantId: TENANT, secret: JSON.stringify(priv) })
    await expect(verifyTenantJwt(es, 'legacy-secret-de-prueba-123456789012')).rejects.toThrow()
  })
})

describe('HU-446 · tenantSigningKeyFromEnv', () => {
  it('prioriza la llave privada y completa el kid desde SUPABASE_JWT_KID', async () => {
    const { priv } = await ecJwk()
    const m = tenantSigningKeyFromEnv({ SUPABASE_JWT_PRIVATE_KEY: JSON.stringify(priv), SUPABASE_JWT_KID: 'kid-env', SUPABASE_JWT_SECRET: 'legacy' })!
    expect(isJwkMaterial(m)).toBe(true)
    expect(JSON.parse(m).kid).toBe('kid-env')
  })

  it('respeta el kid que ya trae el JWK', async () => {
    const { priv } = await ecJwk('propio')
    const m = tenantSigningKeyFromEnv({ SUPABASE_JWT_PRIVATE_KEY: JSON.stringify(priv), SUPABASE_JWT_KID: 'otro' })!
    expect(JSON.parse(m).kid).toBe('propio')
  })

  it('sin llave privada cae al legacy secret; sin ninguno, undefined', () => {
    expect(tenantSigningKeyFromEnv({ SUPABASE_JWT_SECRET: 'legacy' })).toBe('legacy')
    expect(tenantSigningKeyFromEnv({})).toBeUndefined()
    expect(tenantSigningKeyFromEnv({ SUPABASE_JWT_PRIVATE_KEY: '  ', SUPABASE_JWT_SECRET: 'x' })).toBe('x')
  })
})
