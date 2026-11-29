#!/usr/bin/env node
/**
 * HU-154 AC-2/AC-4 · Guard estático de accesibilidad del storefront.
 *
 * Revisa el JSX de `apps/web/src` (y `packages/ui/src`, que la tienda usa) con
 * el AST de TypeScript y falla (exit 1) ante barreras que un lector de pantalla
 * o el teclado no pueden superar:
 *   - img-alt          <img>/<Image> sin `alt` (decorativa → alt="").
 *   - button-name      <button> sin texto ni aria-label/aria-labelledby/title.
 *   - control-label    <input>/<select>/<textarea> visibles sin etiqueta
 *                      (dentro de <label>, `id` asociado, aria-label o aria-labelledby).
 *   - click-anchor     <a onClick> sin `href` (no es enfocable por teclado).
 *   - click-div        <div>/<span> con onClick sin role + tabIndex (no operable por teclado).
 *   - tabindex-positive tabIndex > 0 (rompe el orden de tabulación).
 *
 * Complementa la auditoría axe de las E2E (contraste y DOM real).
 * Uso: `node scripts/check-a11y.mjs` (CI).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(join(ROOT, 'apps/web/package.json'))
const ts = require('typescript')
const DIRS = ['apps/web/src', 'packages/ui/src']

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (!['node_modules', '__tests__', '.next'].includes(name)) walk(p, out) }
    else if (name.endsWith('.tsx') && !name.endsWith('.test.tsx')) out.push(p)
  }
  return out
}

const attrsOf = (el) => {
  const m = new Map()
  for (const a of el.attributes.properties) {
    if (ts.isJsxSpreadAttribute(a)) { m.set('...', true); continue }
    m.set(a.name.getText(), a.initializer ?? true)
  }
  return m
}
const tagOf = (el) => el.tagName.getText()
const literal = (init) => (init && init !== true && ts.isStringLiteral(init) ? init.text : init && init !== true && ts.isJsxExpression(init) && init.expression && ts.isStringLiteral(init.expression) ? init.expression.text : null)

/** ¿El elemento (con hijos) aporta un nombre accesible por su contenido? */
function hasTextContent(node) {
  if (!ts.isJsxElement(node)) return false
  for (const c of node.children) {
    if (ts.isJsxText(c) && c.text.trim()) return true
    if (ts.isJsxExpression(c) && c.expression) return true // {texto}/{tx(...)} → se asume texto
    if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)) {
      const open = ts.isJsxElement(c) ? c.openingElement : c
      const tag = tagOf(open)
      const a = attrsOf(open)
      if (a.has('aria-label') || a.has('...')) return true
      if (/^(svg|Icon|.*Icon)$/.test(tag)) continue
      if (tag === 'span' && literal(a.get('className'))?.includes('sr-only')) return true
      if (tag === 'img' || tag === 'Image') { if (literal(a.get('alt'))) return true; continue }
      if (hasTextContent(c) || tag === 'T') return true
      if (ts.isJsxSelfClosingElement(c) && !/^[a-z]/.test(tag)) return true // componente propio: se asume que rinde texto
    }
  }
  return false
}

function insideLabel(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p) && tagOf(p.openingElement) === 'label') return true
  }
  return false
}

const errors = []
for (const base of DIRS) {
  for (const file of walk(join(ROOT, base))) {
    const rel = relative(ROOT, file).split('\\').join('/')
    const src = readFileSync(file, 'utf8')
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const report = (node, rule, msg) => {
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
      const prev = src.split('\n')[line - 2] ?? ''
      if (prev.includes(`a11y-ignore ${rule}`) || prev.includes('a11y-ignore-next-line')) return
      errors.push(`${rel}:${line} [${rule}] ${msg}`)
    }
    const visit = (node) => {
      const open = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null
      if (open) {
        const tag = tagOf(open)
        const a = attrsOf(open)
        const spread = a.has('...')
        if ((tag === 'img' || tag === 'Image') && !a.has('alt') && !spread) report(open, 'img-alt', `<${tag}> sin alt (usa alt="" si es decorativa)`)
        if (tag === 'button' && !spread && !a.has('aria-label') && !a.has('aria-labelledby') && !a.has('title') && !hasTextContent(node)) {
          report(open, 'button-name', '<button> sin nombre accesible (texto, aria-label o title)')
        }
        if (['input', 'select', 'textarea'].includes(tag) && !spread) {
          const type = literal(a.get('type')) ?? ''
          const hidden = ['hidden', 'submit', 'button', 'reset', 'image'].includes(type)
          if (!hidden && !a.has('aria-label') && !a.has('aria-labelledby') && !a.has('id') && !insideLabel(node)) {
            report(open, 'control-label', `<${tag}> sin etiqueta (envuélvelo en <label>, usa id+htmlFor o aria-label)`)
          }
        }
        if (tag === 'a' && a.has('onClick') && !a.has('href') && !spread) report(open, 'click-anchor', '<a onClick> sin href: usa <button>')
        // Telones (aria-hidden) y diálogos cierran por clic además de Escape/botón: permitidos.
        const exempt = a.has('aria-hidden') || ['dialog', 'presentation', 'none'].includes(literal(a.get('role')) ?? '')
        if ((tag === 'div' || tag === 'span' || tag === 'li') && a.has('onClick') && !spread && !exempt && !(a.has('role') && a.has('tabIndex'))) {
          report(open, 'click-div', `<${tag} onClick> sin role + tabIndex (no operable por teclado): usa <button>`)
        }
        const ti = a.get('tabIndex')
        if (ti && ti !== true && ts.isJsxExpression(ti) && ti.expression && ts.isNumericLiteral(ti.expression) && Number(ti.expression.text) > 0) {
          report(open, 'tabindex-positive', 'tabIndex > 0 rompe el orden de tabulación')
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
}

if (errors.length) {
  console.error(`✗ Accesibilidad (HU-154): ${errors.length} problema(s)\n  ` + errors.join('\n  '))
  process.exit(1)
}
console.log('✓ Accesibilidad (HU-154): sin barreras estáticas en el storefront (img-alt, button-name, control-label, click-*, tabindex)')
