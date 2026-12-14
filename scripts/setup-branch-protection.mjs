#!/usr/bin/env node
/**
 * HU-514 · Protección de ramas del flujo pruebas → staging → producción.
 * Aplica (idempotente) las reglas de `docs/CICD.md` §4 con la API REST de GitHub:
 *   - `develop` (staging): PR obligatorio + checks CI y «Gate de promoción» (E2E críticos).
 *   - `main` (producción): lo mismo + 1 aprobación + checks de infraestructura.
 *   - `test`: solo el check de CI (rama de integración rápida).
 * Uso: GITHUB_TOKEN=<token con admin del repo> node scripts/setup-branch-protection.mjs owner/repo [--dry-run]
 */
import { fileURLToPath } from 'node:url'

export const CHECKS = {
  ci: 'Lint · Type-check · Unit',
  rls: 'RLS · Postgres real',
  e2e: 'Gate de promoción',
  infra: 'Infra · CDK synth y pruebas',
}

/** Reglas por rama (puras, para probar sin red). */
export function protectionFor(branch) {
  const base = {
    enforce_admins: true,
    required_linear_history: false,
    allow_force_pushes: false,
    allow_deletions: false,
    restrictions: null,
  }
  if (branch === 'test') {
    return { ...base, enforce_admins: false, required_status_checks: { strict: false, contexts: [CHECKS.ci] }, required_pull_request_reviews: null }
  }
  if (branch === 'develop') {
    return { ...base, required_status_checks: { strict: true, contexts: [CHECKS.ci, CHECKS.rls, CHECKS.e2e] }, required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: true } }
  }
  if (branch === 'main') {
    return { ...base, required_status_checks: { strict: true, contexts: [CHECKS.ci, CHECKS.rls, CHECKS.e2e, CHECKS.infra] }, required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true } }
  }
  throw new Error(`Rama sin reglas: ${branch}`)
}

async function main() {
  const repo = process.argv[2]
  const dry = process.argv.includes('--dry-run')
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) { console.error('Uso: node scripts/setup-branch-protection.mjs owner/repo [--dry-run]'); process.exit(2) }
  const token = process.env.GITHUB_TOKEN
  if (!token && !dry) { console.error('Falta GITHUB_TOKEN (con permiso de administración del repo).'); process.exit(2) }
  for (const branch of ['test', 'develop', 'main']) {
    const body = protectionFor(branch)
    if (dry) { console.log(`# ${branch}\n${JSON.stringify(body, null, 2)}`); continue }
    const r = await fetch(`https://api.github.com/repos/${repo}/branches/${branch}/protection`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      body: JSON.stringify(body),
    })
    console.log(`${r.ok ? '✓' : '✗'} ${branch}: ${r.status}${r.ok ? '' : ' ' + (await r.text()).slice(0, 200)}`)
    if (!r.ok) process.exitCode = 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
