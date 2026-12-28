#!/usr/bin/env node
/**
 * HU-364 AC-4 · Verifica que producción esté separada de dev/test, comparando las
 * variables reales de cada app y ambiente contra las reglas de
 * `docs/ENV-VARS-MATRIZ.md`. NUNCA imprime valores: solo nombres y la regla rota.
 *
 * Uso:
 *   # 1) Exportar las variables de cada proyecto y ambiente (fuera del repo):
 *   #    vercel env pull /tmp/env/web.prod.env --environment=production   (en merkiai-web)
 *   #    vercel env pull /tmp/env/web.dev.env  --environment=preview …     (idem admin/console, dev/test)
 *   # 2) Verificar y borrar la carpeta:
 *   node scripts/verify-env-separation.mjs /tmp/env && rm -rf /tmp/env
 *
 * Archivos esperados: `<app>.<amb>.env` con app ∈ web|admin|console|pos y amb ∈ prod|staging|test
 * (`dev` se acepta como alias de staging).
 * Los que falten se omiten (se avisa).
 *
 * Reglas (por celda de la matriz):
 *   propio            → el valor de prod difiere del de dev y test
 *   compartido        → igual entre las apps de ese ambiente; prod distinto de staging/test
 *                       (también se acepta la forma antigua `compartido-<amb>`)
 *   = <app>           → igual al de esa app en el mismo ambiente
 *   igual en los 3    → sin regla
 * Además, cualquier variable con nombre de secreto (KEY, SECRET, TOKEN, PASSWORD,
 * PRIVATE) no puede tener en prod el mismo valor que en dev o test.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const APPS = ['web', 'admin', 'console', 'pos']
export const ENVS = ['prod', 'dev', 'test']
const SECRET_RE = /(KEY|SECRET|TOKEN|PASSWORD|PRIVATE)/

/** Parser mínimo de .env (KEY=VALUE, comillas, comentarios). Puro. */
export function parseEnv(text) {
  const out = {}
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

/** Reglas por app y variable desde la matriz: { web: { VAR: { prod, dev, test } } }. Puro. */
export function parseMatrix(md) {
  const rules = {}
  let app = null
  for (const line of String(md).split('\n')) {
    // Acepta «## merkiai-web» y «## 1. merkiai-web (…)».
    const h = /^##\s+(?:\d+\.\s+)?merkiai-(web|admin|console|pos)\b/.exec(line)
    if (h) { app = h[1]; rules[app] = {}; continue }
    if (/^##\s/.test(line)) { app = null; continue }
    if (!app || !line.startsWith('|') || /^\|\s*-/.test(line) || /\|\s*Variable\s*\|/.test(line)) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    if (cells.length < 5) continue
    if (/~~/.test(cells[0])) continue // retiradas
    const names = [...cells[0].matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((m) => m[1])
    const [prod, dev, test] = cells.slice(-3)
    for (const n of names) rules[app][n] = { prod, dev, test }
  }
  return rules
}

/**
 * Compara los entornos: `envs[app][amb]` = objeto de variables (o undefined si no
 * se exportó). Devuelve la lista de violaciones (sin valores). Puro.
 */
export function checkSeparation(rules, envs) {
  const problems = []
  const val = (app, amb, v) => envs[app]?.[amb]?.[v]
  const has = (x) => x !== undefined && x !== ''
  for (const app of APPS) {
    const prod = envs[app]?.prod
    if (!prod) continue
    for (const v of Object.keys(prod)) {
      const r = rules[app]?.[v]
      const p = val(app, 'prod', v)
      if (!has(p)) continue
      const sameAsNonProd = ['dev', 'test'].filter((amb) => has(val(app, amb, v)) && val(app, amb, v) === p)
      const kind = (r?.prod ?? '').toLowerCase()
      const sharedAll = /igual en los 3/.test(kind)
      if (!sharedAll && sameAsNonProd.length && (/propio|compartido/.test(kind) || SECRET_RE.test(v))) {
        problems.push({ app, variable: v, rule: `prod igual a ${sameAsNonProd.join('/')} (debe ser propio de producción)` })
      }
    }
    for (const amb of ENVS) {
      const e = envs[app]?.[amb]
      if (!e) continue
      for (const [v, r] of Object.entries(rules[app] ?? {})) {
        const cell = String(r[amb] ?? '').toLowerCase()
        const eq = /^=\s*(web|admin|console)/.exec(cell)
        if (eq && has(e[v]) && envs[eq[1]]?.[amb] && has(val(eq[1], amb, v)) && val(eq[1], amb, v) !== e[v]) {
          problems.push({ app, variable: v, rule: `${amb}: debe ser igual al de ${eq[1]}` })
        }
        if (/^compartido\b/.test(cell) && has(e[v])) {
          for (const other of APPS) {
            if (other === app) continue
            const oc = String(rules[other]?.[v]?.[amb] ?? '').toLowerCase()
            const otherShared = oc === cell || (/^compartido\b/.test(oc) && /^compartido$/.test(cell))
            if (otherShared && has(val(other, amb, v)) && val(other, amb, v) !== e[v] && app < other) {
              problems.push({ app, variable: v, rule: `${amb}: debe ser igual en ${app} y ${other} (${cell})` })
            }
          }
        }
      }
    }
  }
  return problems
}

function main() {
  const dir = process.argv[2]
  if (!dir || !existsSync(dir)) {
    console.error('Uso: node scripts/verify-env-separation.mjs <carpeta con <app>.<amb>.env>')
    process.exit(2)
  }
  const ROOT = fileURLToPath(new URL('..', import.meta.url))
  const rules = parseMatrix(readFileSync(join(ROOT, 'docs/ENV-VARS-MATRIZ.md'), 'utf8'))
  const envs = {}
  const files = new Set(readdirSync(dir))
  for (const app of APPS) {
    envs[app] = {}
    for (const amb of ENVS) {
      // Staging: `<app>.staging.env` (o el nombre antiguo `<app>.dev.env`).
      const names = amb === 'dev' ? [`${app}.staging.env`, `${app}.dev.env`] : [`${app}.${amb}.env`]
      const f = names.find((n) => files.has(n))
      if (f) envs[app][amb] = parseEnv(readFileSync(join(dir, f), 'utf8'))
      else console.warn(`· falta ${names[0]} (se omite)`)
    }
  }
  const problems = checkSeparation(rules, envs)
  if (problems.length) {
    console.error(`\n✗ ${problems.length} problema(s) de separación:`)
    for (const p of problems) console.error(`  - ${p.app} · ${p.variable}: ${p.rule}`)
    process.exit(1)
  }
  console.log('✓ Producción separada de staging/test según la matriz (sin valores compartidos indebidos)')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
