#!/usr/bin/env node
/**
 * HU-520 · Guard anti Host-header / cache-key injection.
 *
 * Ningún código de las apps o paquetes puede leer `X-Forwarded-Host`,
 * `X-Forwarded-Proto`, `X-Forwarded-Scheme`, `X-Host`, `X-Original-URL`,
 * `X-Rewrite-URL` ni `Forwarded` para decidir la tienda o armar URLs: esas
 * cabeceras no forman parte de la llave de caché del CDN. El host sale de
 * `@merkiai/tenancy/trusted-host` (solo `Host`, https). Única excepción: ese módulo,
 * que las usa para DETECTAR la discrepancia y no cachear.
 *
 *   node scripts/check-host-headers.mjs
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ALLOWED = new Set(['packages/tenancy/src/trusted-host.ts'])
export const UNKEYED = /['"`](x-forwarded-host|x-forwarded-proto|x-forwarded-scheme|x-forwarded-server|x-host|x-original-url|x-rewrite-url|forwarded)['"`]/i

function walk(dir, acc = []) {
  for (const f of readdirSync(dir)) {
    if (['node_modules', '.next', '__tests__', 'dist'].includes(f)) continue
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, acc)
    else if (/\.(ts|tsx|js|mjs)$/.test(f) && !/\.test\./.test(f)) acc.push(p)
  }
  return acc
}

export function findUnkeyedHeaderReads(root = ROOT) {
  const out = []
  for (const base of ['apps', 'packages']) {
    const dir = join(root, base)
    if (!existsSync(dir)) continue
    for (const pkg of readdirSync(dir)) {
      const src = join(dir, pkg, 'src')
      if (!existsSync(src)) continue
      for (const f of walk(src)) {
        const rel = relative(root, f).split('\\').join('/')
        if (ALLOWED.has(rel)) continue
        readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
          if (/^\s*(\*|\/\/)/.test(line)) return
          if (UNKEYED.test(line)) out.push(`${rel}:${i + 1}`)
        })
      }
    }
  }
  return out
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const hits = findUnkeyedHeaderReads()
  if (hits.length) {
    for (const h of hits) console.log(`✗ lee una cabecera fuera de la llave de caché: ${h}`)
    console.log('\nUsa @merkiai/tenancy/trusted-host (solo Host, https). Ver docs/CDN-CLOUDFLARE.md §5.')
    process.exit(1)
  }
  console.log('✓ Host confiable (HU-520): ninguna app lee X-Forwarded-Host/Proto ni cabeceras de reescritura')
}
