import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv, parseMatrix, checkSeparation } from '../verify-env-separation.mjs'

const MATRIX = `
## merkiai-web (storefront)

| Variable | Descripción | prod | dev | test |
|---|---|---|---|---|
| \`SUPABASE_JWT_SECRET\` | x | propio | propio | propio |
| \`INTERNAL_API_SECRET\` | x | compartido-prod | compartido-dev | compartido-test |
| \`TENANT_RESOLUTION_STRICT\` | x | \`true\` | \`true\` | \`true\` |
| \`NEXT_PUBLIC_HEXCLAVE_PROJECT_ID\` | x | igual en los 3 | igual en los 3 | igual en los 3 |
| ~~\`DRAFT_SECRET\`~~ | muerta | borrar | borrar | borrar |

## merkiai-admin (panel)

| Variable | Descripción | prod | dev | test |
|---|---|---|---|---|
| \`SUPABASE_JWT_SECRET\` | x | = web | = web | = web |
| \`INTERNAL_API_SECRET\` | x | compartido-prod | compartido-dev | compartido-test |

## Otra sección
| \`NO_CUENTA\` | x | propio | propio | propio |
`

test('parseEnv: comillas, export y comentarios', () => {
  assert.deepEqual(parseEnv('# c\nA=1\nexport B="dos tres"\nC=\'x=y\'\n\nmal linea'), { A: '1', B: 'dos tres', C: 'x=y' })
})

test('parseMatrix: reglas por app, ignora retiradas y otras secciones', () => {
  const r = parseMatrix(MATRIX)
  assert.equal(r.web.SUPABASE_JWT_SECRET.prod, 'propio')
  assert.equal(r.admin.SUPABASE_JWT_SECRET.dev, '= web')
  assert.equal(r.web.DRAFT_SECRET, undefined)
  assert.equal(r.web.NO_CUENTA, undefined)
})

const ok = () => ({
  web: {
    prod: { SUPABASE_JWT_SECRET: 'p1', INTERNAL_API_SECRET: 'ip', TENANT_RESOLUTION_STRICT: 'true', NEXT_PUBLIC_HEXCLAVE_PROJECT_ID: 'same' },
    dev: { SUPABASE_JWT_SECRET: 'd1', INTERNAL_API_SECRET: 'id', TENANT_RESOLUTION_STRICT: 'true', NEXT_PUBLIC_HEXCLAVE_PROJECT_ID: 'same' },
    test: { SUPABASE_JWT_SECRET: 't1', INTERNAL_API_SECRET: 'it' },
  },
  admin: {
    prod: { SUPABASE_JWT_SECRET: 'p1', INTERNAL_API_SECRET: 'ip' },
    dev: { SUPABASE_JWT_SECRET: 'd1', INTERNAL_API_SECRET: 'id' },
  },
  console: {},
})

test('ambientes bien separados → sin problemas (los "true" iguales no cuentan)', () => {
  assert.deepEqual(checkSeparation(parseMatrix(MATRIX), ok()), [])
})

test('secreto de prod reutilizado en dev → problema, sin exponer el valor', () => {
  const e = ok(); e.web.dev.SUPABASE_JWT_SECRET = 'p1'
  const p = checkSeparation(parseMatrix(MATRIX), e)
  assert.ok(p.some((x) => x.app === 'web' && x.variable === 'SUPABASE_JWT_SECRET' && /prod igual a dev/.test(x.rule)))
  assert.ok(!JSON.stringify(p).includes('p1'))
})

test('"= web" y "compartido" deben coincidir entre apps del mismo ambiente', () => {
  const e = ok(); e.admin.prod.SUPABASE_JWT_SECRET = 'otro'; e.admin.dev.INTERNAL_API_SECRET = 'distinto'
  const p = checkSeparation(parseMatrix(MATRIX), e)
  assert.ok(p.some((x) => x.app === 'admin' && x.variable === 'SUPABASE_JWT_SECRET' && /igual al de web/.test(x.rule)))
  assert.ok(p.some((x) => x.variable === 'INTERNAL_API_SECRET' && /dev: debe ser igual en admin y web/.test(x.rule)))
})

test('"igual en los 3" no se marca aunque coincida; un secreto sin fila sí', () => {
  const e = ok(); e.web.prod.SOME_API_KEY = 'k'; e.web.test.SOME_API_KEY = 'k'
  const p = checkSeparation(parseMatrix(MATRIX), e)
  assert.ok(!p.some((x) => x.variable === 'NEXT_PUBLIC_HEXCLAVE_PROJECT_ID'))
  assert.ok(p.some((x) => x.variable === 'SOME_API_KEY'))
})

test('la matriz real del repo se puede parsear', () => {
  const md = readFileSync(fileURLToPath(new URL('../../docs/ENV-VARS-MATRIZ.md', import.meta.url)), 'utf8')
  const r = parseMatrix(md)
  assert.equal(r.web.SUPABASE_JWT_SECRET.prod, 'propio')
  assert.ok(Object.keys(r.admin).length > 10)
  assert.ok(Object.keys(r.console).length > 5)
  assert.ok(Object.keys(r.pos).length > 3)
  assert.equal(r.admin.SUPABASE_JWT_SECRET.dev, '= web')
  assert.equal(r.web.INTERNAL_API_SECRET.prod, 'compartido')
})

test('formato v400: «compartido» sin sufijo también exige igualdad entre apps del ambiente', () => {
  const md = MATRIX.replace(/compartido-(prod|dev|test)/g, 'compartido').replace('## merkiai-web', '## 1. merkiai-web')
  const e = ok(); e.admin.dev.INTERNAL_API_SECRET = 'distinto'
  const p = checkSeparation(parseMatrix(md), e)
  assert.ok(p.some((x) => x.variable === 'INTERNAL_API_SECRET' && /dev: debe ser igual en admin y web/.test(x.rule)))
  assert.deepEqual(checkSeparation(parseMatrix(md), ok()), [])
})
