import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countLoose, compare } from '../check-ui-consistency.mjs'

test('HU-532 · detecta botones primarios armados a mano y estados vacíos sueltos', () => {
  const src = `<button className="rounded-full bg-brand-primary px-4">Ok</button>
<Link href="/x" className={buttonClass('primary')}>Ir</Link>
<p className="text-sm"><T>Aún no hay nada.</T></p>
<EmptyList title="No hay" />`
  assert.deepEqual(countLoose(src), { 'loose-primary-button': 1, 'loose-empty-state': 1 })
})

test('HU-532 · ratchet: solo falla si supera la línea base', () => {
  const cur = { 'a.tsx': { 'loose-primary-button': 2, 'loose-empty-state': 0 }, 'b.tsx': { 'loose-primary-button': 1, 'loose-empty-state': 0 } }
  const over = compare(cur, { 'a.tsx': { 'loose-primary-button': 2 } })
  assert.deepEqual(over, [{ file: 'b.tsx', rule: 'loose-primary-button', n: 1, max: 0 }])
})
