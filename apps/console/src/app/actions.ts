'use server'

import { localizeForPanel } from '@/lib/server-i18n'
import { revalidatePath } from 'next/cache'
import { requirePlatformOperator } from '@/lib/platform-auth'
import { platformDb } from '@/lib/platform-db'
import { parsePlanForm, buildEntitlements } from '@/lib/plan-validation'
import { ENTITLEMENTS_CATALOG, ADMIN_SECTIONS, STAFF_ROLES } from '@merkiai/tenancy'
import { parsePresetForm } from '@/lib/preset-validation'
import { getPlans } from '@/lib/plans'
import { provisionTenant, ensureTenantTeam } from '@/lib/provisioning'
import { adminIdentity } from '@/lib/admin-identity'
import { provisionOwnerProfile, seedTenantConfigViaAdmin, purgeTenantViaAdmin } from '@/lib/admin-provision'
import { parseInfraForm, upsertTenantInfra, deleteTenantInfra, getInfraSecretRefs, setInfraSecretRefs } from '@/lib/tenant-infra'
import { getSecretsVault } from '@/lib/vault'
import { getTenant, updateTenant, deleteTenant as deleteTenantRow, upsertPlanRow, countTenantsOnPlan, deletePlanRow, upsertPresetRow, deletePresetRow } from '@merkiai/database/platform/tenants'

const SUBDOMAIN_RE = /^[a-z0-9-]{2,40}$/

/** Estado del formulario de creación de tenant (para `useActionState`). */
export interface CreateTenantState {
  ok: boolean
  error?: string
  message?: string
  warnings?: string[]
}

/**
 * Aprovisiona un tenant nuevo (HU-209). Gated por `platform:operate`.
 * Firma compatible con `useActionState`: devuelve estado para que la UI muestre
 * error/éxito/warnings (antes tragaba el error en silencio).
 */
async function createTenant__impl(
  _prev: CreateTenantState,
  formData: FormData,
): Promise<CreateTenantState> {
  await requirePlatformOperator()
  const name = String(formData.get('name') ?? '').trim()
  const subdomain = String(formData.get('subdomain') ?? '').trim().toLowerCase()
  const ownerEmail = String(formData.get('ownerEmail') ?? '').trim()
  const plan = String(formData.get('plan') ?? 'free').trim().toLowerCase() || 'free'

  if (!name) return { ok: false, error: 'El nombre del negocio es obligatorio.' }
  if (!SUBDOMAIN_RE.test(subdomain)) {
    return { ok: false, error: 'Subdominio inválido: usa 2–40 caracteres a–z, 0–9 o guion.' }
  }
  // El plan debe existir en el catálogo (además de la FK tenants_plan_fk).
  const plans = await getPlans()
  if (!plans.some((p) => p.key === plan)) {
    return { ok: false, error: `El plan "${plan}" no existe en el catálogo.` }
  }

  try {
    const res = await provisionTenant(
      { name, subdomain, plan, ownerEmail: ownerEmail || undefined },
      { db: platformDb(), adminIdentity: adminIdentity() },
    )
    const warnings = res.warnings ?? []

    // HU-207: sembrar la config por-tenant (store/payment/shipping/admin_config +
    // página home) vía el admin. Idempotente; falla aparte (no tumba el tenant).
    const seed = await seedTenantConfigViaAdmin({ tenantId: res.tenantId, storeName: name })
    if (!seed.ok) {
      warnings.push(`Config inicial no sembrada (${seed.error}). Reintenta o créala desde el admin.`)
    }

    // Rol de admin del dueño: crea su `profiles` (rol admin + tenant_id) vía el
    // admin. Solo si hay Team (identidad lista) y email. Falla aparte (no tumba).
    if (res.teamId && ownerEmail) {
      const prof = await provisionOwnerProfile({ email: ownerEmail, tenantId: res.tenantId, role: 'super_admin' })
      if (!prof.ok) {
        warnings.push(`Dueño invitado al Team pero no se pudo asignar el rol de super admin (${prof.error}). Reintenta "Invitar dueño".`)
      }
    }

    revalidatePath('/')
    return {
      ok: true,
      message: res.teamId
        ? `Tenant "${name}" creado (${subdomain}.merkiai.com), plan ${plan}.`
        : `Tenant "${name}" creado en modo parcial (sin Team). Revisa los avisos.`,
      warnings: warnings.length ? warnings : undefined,
    }
  } catch (e) {
    // Falla dura previa al insert (subdominio en uso / inválido).
    const msg = e instanceof Error ? e.message.replace(/^\[provision\]\s*/, '') : 'Error desconocido'
    return { ok: false, error: `No se pudo crear el tenant: ${msg}.` }
  }
}


/** Estado de las acciones por-tenant (invitar dueño / eliminar). */
export interface TenantActionState {
  ok: boolean
  error?: string
  message?: string
}

/**
 * Invita (o cambia) al dueño/super-admin de un tenant existente (HU-209).
 * Envía una invitación de Team al email indicado. Requiere que el tenant tenga
 * `stack_team_id` (Team ya creado). Gated por `platform:operate`.
 */
async function inviteTenantOwner__impl(
  _prev: TenantActionState,
  formData: FormData,
): Promise<TenantActionState> {
  await requirePlatformOperator()
  const id = String(formData.get('id') ?? '')
  const email = String(formData.get('ownerEmail') ?? '').trim()
  if (!id || !email) return { ok: false, error: 'Falta el tenant o el email.' }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Email inválido.' }

  const db = platformDb()
  const { data } = await getTenant(db, id, 'stack_team_id, name')
  const row = data as { stack_team_id?: string | null; name?: string } | null

  const identity = adminIdentity()
  if (!identity) {
    return { ok: false, error: 'Stack Auth (proyecto admin) no está configurado en la consola.' }
  }

  // ensureTenantTeam es idempotente y AUTO-REPARA (HU-215): reusa el Team si sigue
  // vivo, crea uno nuevo si falta o si el id guardado quedó muerto (borrado en Stack).
  let teamId: string | null
  try {
    const r = await ensureTenantTeam({ tenantId: id, name: row?.name ?? 'Tienda' }, { db, adminIdentity: identity })
    teamId = r.teamId
  } catch (e) {
    return { ok: false, error: `No se pudo crear el Team en Stack Auth: ${e instanceof Error ? e.message : String(e)}` }
  }
  if (!teamId) {
    return { ok: false, error: 'No se pudo crear el Team (Stack Auth no configurado).' }
  }
  if (!identity.inviteMember) {
    return { ok: false, error: 'El proveedor de identidad no soporta invitaciones.' }
  }
  // Invitación al Team: best-effort e idempotente. Si el dueño YA es miembro
  // (caso reintento), no debe bloquear la asignación del rol.
  let inviteNote = ''
  try {
    await identity.inviteMember(teamId, email)
  } catch (e) {
    inviteNote = ` (aviso: no se reenvió la invitación al Team: ${e instanceof Error ? e.message : String(e)})`
  }

  // Rol de super admin del dueño (profiles en la BD del admin). ESTO es lo que
  // habilita el acceso; sin esto el dueño se une al Team pero ve "Sin acceso".
  const prof = await provisionOwnerProfile({ email, tenantId: id, role: 'super_admin' })
  // Denormaliza el dueño en la fila del tenant (para mostrarlo en el listado).
  await updateTenant(db, id, { owner_email: email })
  revalidatePath('/')
  if (!prof.ok) {
    return { ok: false, error: `No se pudo asignar el rol de super admin: ${prof.error}` }
  }
  return {
    ok: true,
    message: `Dueño ${email} con rol de super admin asignado.${inviteNote} Si ya había iniciado sesión, debe recargar o cerrar sesión y volver a entrar.`,
  }
}

/**
 * Elimina un tenant (HU-209 · zona de peligro). Irreversible: borra el registro
 * de plataforma y (best-effort) el Team en Stack Auth. NO toca los datos del
 * plano de tienda (productos/pedidos con ese `tenant_id`) — pensado para tiendas
 * de prueba / no aprovisionadas. Confirmación por coincidencia de subdominio.
 * Gated por `platform:operate`.
 */
async function deleteTenant__impl(
  _prev: TenantActionState,
  formData: FormData,
): Promise<TenantActionState> {
  await requirePlatformOperator()
  const id = String(formData.get('id') ?? '')
  const confirm = String(formData.get('confirm') ?? '').trim().toLowerCase()
  const subdomain = String(formData.get('subdomain') ?? '').trim().toLowerCase()
  if (!id) return { ok: false, error: 'Falta el tenant.' }
  if (!subdomain || confirm !== subdomain) {
    return { ok: false, error: `La confirmación no coincide. Escribe "${subdomain}" para eliminar.` }
  }

  const db = platformDb()
  const warnings: string[] = []

  // 1) Purga TODOS los datos del plano de tienda de ese tenant (config, contenido,
  //    catálogo, pedidos, clientes, perfiles) vía el admin. Best-effort.
  const purge = await purgeTenantViaAdmin(id)
  if (!purge.ok) warnings.push(`No se purgaron los datos de tienda (${purge.error}).`)

  // 2) Borra el Team en Stack Auth (no dejar huérfanos). Best-effort.
  const { data } = await getTenant(db, id, 'stack_team_id')
  const teamId = (data as { stack_team_id?: string | null } | null)?.stack_team_id
  const identity = adminIdentity()
  if (teamId && identity?.deleteOrg) {
    try { await identity.deleteOrg(teamId) } catch (e) { warnings.push(`No se borró el Team en Stack Auth (${e instanceof Error ? e.message : String(e)}).`) }
  }

  // 3) Borra la fila de plataforma. (El wildcard *.merkiai.com es compartido: no
  //    hay DNS por-tenant que desmontar.)
  const { error } = await deleteTenantRow(db, id)
  if (error) return { ok: false, error: `No se pudo eliminar el tenant: ${error.message}` }
  revalidatePath('/')
  return {
    ok: true,
    message: warnings.length
      ? `Tenant eliminado con avisos: ${warnings.join(' ')}`
      : 'Tenant des-aprovisionado por completo (datos de tienda, Team y registro).',
  }
}

/** Suspende / reactiva un tenant (consola). */
async function setTenantStatus__impl(formData: FormData) {
  await requirePlatformOperator()
  const id = String(formData.get('id') ?? '')
  const status = String(formData.get('status') ?? '')
  if (!id || !['active', 'suspended'].includes(status)) return
  await updateTenant(platformDb(), id, { status })
  revalidatePath('/')
}

/** Crea o edita un plan del catálogo (HU-173). Gated por `platform:operate`. */
async function savePlan__impl(formData: FormData) {
  await requirePlatformOperator()

  // HU-239 v2: features/limits vienen como campos por-clave del catálogo
  // (`feature_<key>` checkbox, `limit_<key>` número). Fallback a JSON crudo si
  // el form los envía (retrocompatibilidad).
  const rawFeatures: Record<string, boolean> = {}
  const rawLimits: Record<string, string> = {}
  for (const def of ENTITLEMENTS_CATALOG) {
    if (def.kind === 'feature') rawFeatures[def.key] = formData.get(`feature_${def.key}`) != null
    else rawLimits[def.key] = String(formData.get(`limit_${def.key}`) ?? '')
  }
  const { features, limits } = buildEntitlements({ features: rawFeatures, limits: rawLimits }, ENTITLEMENTS_CATALOG)
  const featuresJson = formData.get('features') != null ? String(formData.get('features')) : JSON.stringify(features)
  const limitsJson = formData.get('limits') != null ? String(formData.get('limits')) : JSON.stringify(limits)

  const parsed = parsePlanForm({
    key:            String(formData.get('key') ?? ''),
    name:           String(formData.get('name') ?? ''),
    price_cents:    String(formData.get('price_cents') ?? '0'),
    currency:       String(formData.get('currency') ?? 'COP'),
    features:       featuresJson,
    limits:         limitsJson,
    data_isolation: String(formData.get('data_isolation') ?? 'shared'),
    active:         String(formData.get('active') ?? 'true'),
  })
  if (!parsed.ok) return // (la UI valida; el server rechaza en silencio si es inválido)

  // HU-281: matriz rol→secciones por plan (solo roles de staff). Campos
  // `roleacc_<role>_<section>` (checkbox). Rol sin secciones marcadas → se omite
  // (usa el acceso por defecto del código en el admin).
  const sectionKeys = ADMIN_SECTIONS.map((s) => s.key)
  const roleAccess: Record<string, string[]> = {}
  for (const role of STAFF_ROLES) {
    const secs = sectionKeys.filter((k) => formData.get(`roleacc_${role}_${k}`) != null)
    if (secs.length) roleAccess[role] = secs
  }

  await upsertPlanRow(platformDb(), { ...parsed.value, role_access: roleAccess })
  revalidatePath('/')
  revalidatePath('/planes')
}

/** Elimina un plan (HU-239 v2). No borra si algún tenant lo usa. Gated. */
async function deletePlan__impl(formData: FormData) {
  await requirePlatformOperator()
  const key = String(formData.get('key') ?? '').trim()
  if (!key) return
  if ((await countTenantsOnPlan(platformDb(), key)) > 0) return // en uso: no se elimina (la UI avisa)
  await deletePlanRow(platformDb(), key)
  revalidatePath('/planes')
}

/** Estado del formulario de Preset (para `useActionState`). */
export interface PresetActionState { ok: boolean; error?: string; message?: string }

/** Crea o edita un Preset de nicho (HU-233). Gated por `platform:operate`. */
async function savePreset__impl(
  _prev: PresetActionState,
  formData: FormData,
): Promise<PresetActionState> {
  await requirePlatformOperator()
  const parsed = parsePresetForm({
    key:                String(formData.get('key') ?? ''),
    name:               String(formData.get('name') ?? ''),
    niche:              String(formData.get('niche') ?? ''),
    description:        String(formData.get('description') ?? ''),
    theme:              String(formData.get('theme') ?? ''),
    template:           String(formData.get('template') ?? 'default'),
    home_sections:      String(formData.get('home_sections') ?? ''),
    sample_categories:  String(formData.get('sample_categories') ?? ''),
    sample_products:    String(formData.get('sample_products') ?? ''),
    inventory_model:    String(formData.get('inventory_model') ?? 'single'),
    available_in_plans: String(formData.get('available_in_plans') ?? ''),
    active:             String(formData.get('active') ?? 'true'),
    thumbnail_url:      String(formData.get('thumbnail_url') ?? ''),
    blueprint:          String(formData.get('blueprint') ?? ''),
  })
  if (!parsed.ok) return { ok: false, error: parsed.error }

  const { error } = await upsertPresetRow(platformDb(), { ...parsed.value, updated_at: new Date().toISOString() })
  if (error) return { ok: false, error: `No se pudo guardar: ${error.message}` }
  revalidatePath('/presets')
  return { ok: true, message: `Preset "${parsed.value.name}" guardado.` }
}

/** Elimina un Preset (HU-233). Gated. Acción simple (form de la fila). */
async function deletePreset__impl(formData: FormData) {
  await requirePlatformOperator()
  const key = String(formData.get('key') ?? '').trim()
  if (!key) return
  await deletePresetRow(platformDb(), key)
  revalidatePath('/presets')
}

/** Asigna un plan existente a un tenant (HU-173). Gated. */
async function setTenantPlan__impl(formData: FormData) {
  await requirePlatformOperator()
  const id = String(formData.get('id') ?? '')
  const plan = String(formData.get('plan') ?? '').trim().toLowerCase()
  if (!id || !plan) return

  // El plan debe existir en el catálogo (además de la FK tenants_plan_fk).
  const plans = await getPlans()
  if (!plans.some((p) => p.key === plan)) return

  await updateTenant(platformDb(), id, { plan })
  revalidatePath('/')
}

/** Estado del formulario de config de infra por-tenant (para `useActionState`). */
export interface InfraActionState { ok: boolean; error?: string; message?: string }

/**
 * Crea o actualiza la config de infra de un tenant dedicado (HU-361 · ADR-007).
 * Gated por `platform:operate`. Solo config NO secreta (los secretos → vault, HU-362).
 */
async function saveTenantInfraConfig__impl(
  _prev: InfraActionState,
  formData: FormData,
): Promise<InfraActionState> {
  await requirePlatformOperator()
  const parsed = parseInfraForm({
    tenant_id:  String(formData.get('tenant_id') ?? ''),
    db_ref:     String(formData.get('db_ref') ?? ''),
    db_url:     String(formData.get('db_url') ?? ''),
    base_url:   String(formData.get('base_url') ?? ''),
    sentry_dsn: String(formData.get('sentry_dsn') ?? ''),
    region:     String(formData.get('region') ?? ''),
    status:     String(formData.get('status') ?? 'draft'),
    monthly_cost:  String(formData.get('monthly_cost') ?? ''),
    cost_currency: String(formData.get('cost_currency') ?? 'USD'),
  })
  if (!parsed.ok) return { ok: false, error: parsed.error }

  const { error } = await upsertTenantInfra(parsed.value)
  if (error) return { ok: false, error: `No se pudo guardar: ${error}` }
  revalidatePath('/infraestructura')
  return { ok: true, message: 'Configuración de infraestructura guardada.' }
}

/** Elimina la config de infra de un tenant. Gated. Acción simple (form de la fila). */
async function deleteTenantInfraConfig__impl(formData: FormData) {
  await requirePlatformOperator()
  const tenantId = String(formData.get('tenant_id') ?? '').trim()
  if (!tenantId) return
  await deleteTenantInfra(tenantId)
  revalidatePath('/infraestructura')
}

/**
 * Carga/rota los secretos de conexión de un tenant dedicado en el VAULT (HU-362).
 * Cifra cada valor provisto por AWS KMS y guarda SOLO la referencia en
 * `tenant_infra_config`. Campos vacíos = sin cambios. Gated por `platform:operate`.
 */
async function saveTenantInfraSecrets__impl(
  _prev: InfraActionState,
  formData: FormData,
): Promise<InfraActionState> {
  await requirePlatformOperator()
  const tenantId = String(formData.get('tenant_id') ?? '').trim()
  if (!tenantId) return { ok: false, error: 'Falta el tenant.' }

  const values: { key: 'anon' | 'service' | 'jwt'; name: string; value: string }[] = [
    { key: 'anon' as const, name: 'anon', value: String(formData.get('anon_key') ?? '').trim() },
    { key: 'service' as const, name: 'service', value: String(formData.get('service_key') ?? '').trim() },
    { key: 'jwt' as const, name: 'jwt', value: String(formData.get('jwt_secret') ?? '').trim() },
  ].filter((v) => v.value)

  if (values.length === 0) return { ok: false, error: 'Ingresa al menos un secreto para guardar.' }

  try {
    const vault = getSecretsVault()
    const existing = await getInfraSecretRefs(tenantId)
    const newRefs: { anon?: string; service?: string; jwt?: string } = {}
    for (const v of values) {
      const current = existing[v.key]
      if (current) {
        await vault.rotate(current, v.value) // conserva el ref
        newRefs[v.key] = current
      } else {
        newRefs[v.key] = await vault.put(v.name, v.value) // nuevo ref
      }
    }
    const { error } = await setInfraSecretRefs(tenantId, newRefs)
    if (error) return { ok: false, error: `No se pudo guardar la referencia: ${error}` }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Error al cifrar los secretos.' }
  }

  revalidatePath('/infraestructura')
  return { ok: true, message: 'Secretos de conexión guardados y cifrados.' }
}

// ─── Merkiai Pagos (HU-441) ───────────────────────────────────────────────────

export interface PagosActionState { ok: boolean; error?: string; message?: string }

/** Tarifa por plan (% + fijo) de Merkiai Pagos. */
async function savePlanFeeTerms__impl(_prev: PagosActionState, formData: FormData): Promise<PagosActionState> {
  await requirePlatformOperator()
  const { parsePlanFeeForm, upsertPlanFeeTerms } = await import('@/lib/merkiai-pagos')
  const parsed = parsePlanFeeForm(formData)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  try {
    await upsertPlanFeeTerms(platformDb(), parsed.value)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar la tarifa.' }
  }
  revalidatePath('/merkiai-pagos')
  return { ok: true, message: 'Tarifa guardada.' }
}

/** Alta/edición de la cuenta Merkiai Pagos de un tenant. La contraseña va al vault. */
async function saveMerkiaiAccount__impl(_prev: PagosActionState, formData: FormData): Promise<PagosActionState> {
  await requirePlatformOperator()
  const { parseAccountForm, getAccount, upsertAccount, environmentFromPassword } = await import('@/lib/merkiai-pagos')
  const db = platformDb()
  const tenantId = String(formData.get('tenant_id') ?? '').trim()
  const existing = tenantId ? await getAccount(db, tenantId).catch(() => null) : null
  const parsed = parseAccountForm(formData, { hasPassword: Boolean(existing?.password_ref) })
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const v = parsed.value
  try {
    let password_ref = existing?.password_ref ?? null
    let environment = existing?.environment ?? 'test'
    if (v.password) {
      const vault = getSecretsVault()
      if (password_ref) await vault.rotate(password_ref, v.password)
      else password_ref = await vault.put(`payments/${v.tenant_id}/payzen-password`, v.password)
      environment = environmentFromPassword(v.password)
    }
    await upsertAccount(db, {
      tenant_id: v.tenant_id, provider: 'payzen', status: v.status, shop_id: v.shop_id, password_ref, environment,
      fee_pct_override: v.fee_pct_override, fee_fixed_cents_override: v.fee_fixed_cents_override,
    })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar la cuenta.' }
  }
  revalidatePath('/merkiai-pagos')
  return { ok: true, message: 'Cuenta guardada.' }
}

// ─── Dominios propios · Cloudflare for SaaS (HU-431) ──────────────────────────

/** Guarda/rota el token de la API de Cloudflare en el vault; solo la ref queda en BD. */
async function saveHostingToken__impl(_prev: PagosActionState, formData: FormData): Promise<PagosActionState> {
  await requirePlatformOperator()
  const token = String(formData.get('token') ?? '').trim()
  if (token.length < 20) return { ok: false, error: 'Pega el token completo de la API de Cloudflare.' }
  const { getSetting, setSetting, HOSTING_TOKEN_REF_KEY } = await import('@/lib/platform-settings')
  try {
    const db = platformDb()
    const vault = getSecretsVault()
    const ref = await getSetting(db, HOSTING_TOKEN_REF_KEY)
    if (ref) await vault.rotate(ref, token)
    else await setSetting(db, HOSTING_TOKEN_REF_KEY, await vault.put('hosting/cloudflare-token', token))
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo guardar el token.' }
  }
  revalidatePath('/infraestructura')
  return { ok: true, message: 'Token guardado y cifrado.' }
}

/**
 * HU-516 · piloto de dominios en Cloudflare for SaaS: pasa un comercio (y todos
 * sus dominios propios) a Cloudflare, o lo devuelve al proveedor global. El alta
 * en Cloudflare emite el certificado antes de que el comerciante cambie su DNS.
 */
async function setTenantHosting__impl(_prev: PagosActionState, formData: FormData): Promise<PagosActionState> {
  await requirePlatformOperator()
  const tenantId = String(formData.get('tenant_id') ?? '')
  const target = String(formData.get('provider') ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) return { ok: false, error: 'Comercio inválido.' }
  const provider = target === 'cloudflare' ? 'cloudflare' as const : null
  const { setTenantHostingProvider, listDomains, markDomainHosting } = await import('@merkiai/database/platform/custom-domains')
  const { getHostingProvider } = await import('@/lib/hosting')
  const db = platformDb()
  try {
    await setTenantHostingProvider(db, tenantId, provider)
    if (provider) {
      const hp = getHostingProvider({ hosting_provider: provider })
      const domains = (await listDomains(db, tenantId)).filter((d) => d.status !== 'pending')
      let fails = 0
      for (const d of domains) {
        const r = await hp.linkDomain(d.domain)
        if (r.ok) await markDomainHosting(db, d.id, { provider, linked: true }).catch(() => undefined)
        else { fails++; if (r.internalDetail) console.warn(`[hosting] piloto ${d.domain}: ${r.internalDetail}`) }
      }
      revalidatePath('/infraestructura')
      return fails ? { ok: false, error: `Comercio en Cloudflare, pero ${fails} dominio(s) no se pudieron dar de alta. Revisa la zona y el token.` } : { ok: true, message: `Comercio en Cloudflare: ${domains.length} dominio(s) dados de alta.` }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'No se pudo cambiar el proveedor.' }
  }
  revalidatePath('/infraestructura')
  return { ok: true, message: 'El comercio vuelve al proveedor global.' }
}

/** HU-516 · consulta el estado (TLS/DNS) de los dominios en Cloudflare y registra la primera activación. */
async function refreshHostingStatus__impl(_prev: PagosActionState, _formData: FormData): Promise<PagosActionState> {
  await requirePlatformOperator()
  const { listHostingDomains, markDomainHosting } = await import('@merkiai/database/platform/custom-domains')
  const { getHostingProvider } = await import('@/lib/hosting')
  const db = platformDb()
  const rows = (await listHostingDomains(db)).filter((d) => (d.tenantProvider ?? d.hostingProvider) === 'cloudflare' && !d.activeAt)
  const hp = getHostingProvider({ hosting_provider: 'cloudflare' })
  let active = 0
  for (const d of rows.slice(0, 50)) {
    const st = await hp.getStatus(d.domain).catch(() => null)
    if (st?.active) { active++; await markDomainHosting(db, d.id, { provider: 'cloudflare', active: true }).catch(() => undefined) }
  }
  revalidatePath('/infraestructura')
  return { ok: true, message: `Revisados ${rows.length} dominio(s); ${active} quedaron activos.` }
}

// HU-466 F6 · los mensajes de cada acción vuelven en el idioma del panel.
export async function createTenant(...args: Parameters<typeof createTenant__impl>): ReturnType<typeof createTenant__impl> {
  return localizeForPanel(await createTenant__impl(...args))
}
export async function inviteTenantOwner(...args: Parameters<typeof inviteTenantOwner__impl>): ReturnType<typeof inviteTenantOwner__impl> {
  return localizeForPanel(await inviteTenantOwner__impl(...args))
}
export async function deleteTenant(...args: Parameters<typeof deleteTenant__impl>): ReturnType<typeof deleteTenant__impl> {
  return localizeForPanel(await deleteTenant__impl(...args))
}
export async function setTenantStatus(...args: Parameters<typeof setTenantStatus__impl>): ReturnType<typeof setTenantStatus__impl> {
  return localizeForPanel(await setTenantStatus__impl(...args))
}
export async function savePlan(...args: Parameters<typeof savePlan__impl>): ReturnType<typeof savePlan__impl> {
  return localizeForPanel(await savePlan__impl(...args))
}
export async function deletePlan(...args: Parameters<typeof deletePlan__impl>): ReturnType<typeof deletePlan__impl> {
  return localizeForPanel(await deletePlan__impl(...args))
}
export async function savePreset(...args: Parameters<typeof savePreset__impl>): ReturnType<typeof savePreset__impl> {
  return localizeForPanel(await savePreset__impl(...args))
}
export async function deletePreset(...args: Parameters<typeof deletePreset__impl>): ReturnType<typeof deletePreset__impl> {
  return localizeForPanel(await deletePreset__impl(...args))
}
export async function setTenantPlan(...args: Parameters<typeof setTenantPlan__impl>): ReturnType<typeof setTenantPlan__impl> {
  return localizeForPanel(await setTenantPlan__impl(...args))
}
export async function saveTenantInfraConfig(...args: Parameters<typeof saveTenantInfraConfig__impl>): ReturnType<typeof saveTenantInfraConfig__impl> {
  return localizeForPanel(await saveTenantInfraConfig__impl(...args))
}
export async function deleteTenantInfraConfig(...args: Parameters<typeof deleteTenantInfraConfig__impl>): ReturnType<typeof deleteTenantInfraConfig__impl> {
  return localizeForPanel(await deleteTenantInfraConfig__impl(...args))
}
export async function saveTenantInfraSecrets(...args: Parameters<typeof saveTenantInfraSecrets__impl>): ReturnType<typeof saveTenantInfraSecrets__impl> {
  return localizeForPanel(await saveTenantInfraSecrets__impl(...args))
}
export async function savePlanFeeTerms(...args: Parameters<typeof savePlanFeeTerms__impl>): ReturnType<typeof savePlanFeeTerms__impl> {
  return localizeForPanel(await savePlanFeeTerms__impl(...args))
}
export async function saveMerkiaiAccount(...args: Parameters<typeof saveMerkiaiAccount__impl>): ReturnType<typeof saveMerkiaiAccount__impl> {
  return localizeForPanel(await saveMerkiaiAccount__impl(...args))
}
export async function saveHostingToken(...args: Parameters<typeof saveHostingToken__impl>): ReturnType<typeof saveHostingToken__impl> {
  return localizeForPanel(await saveHostingToken__impl(...args))
}
export async function setTenantHosting(...args: Parameters<typeof setTenantHosting__impl>): ReturnType<typeof setTenantHosting__impl> {
  return localizeForPanel(await setTenantHosting__impl(...args))
}
export async function refreshHostingStatus(...args: Parameters<typeof refreshHostingStatus__impl>): ReturnType<typeof refreshHostingStatus__impl> {
  return localizeForPanel(await refreshHostingStatus__impl(...args))
}
