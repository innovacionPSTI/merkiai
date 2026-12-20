#!/usr/bin/env node
/**
 * E25 · HU-506 · Agente de datáfono de PRUEBA (protocolo en docs/POS-AGENTE-LOCAL.md).
 * Aprueba los montos pares, rechaza los impares y deja «en curso» 4 s los
 * mayores a 1.000.000. Idempotente por `reference`. Solo escucha en localhost.
 *
 *   node scripts/pos-terminal-mock.mjs [puerto=9100]
 *   → en la caja: Datáfono «Integrado por el agente local», dirección http://localhost:9100/terminal
 */
import { createServer } from 'node:http'
import { randomInt } from 'node:crypto'

const port = Number(process.argv[2] ?? 9100)
const charges = new Map() // reference → { result, readyAt }

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' }
const send = (res, body) => { res.writeHead(200, { 'content-type': 'application/json', ...cors }); res.end(JSON.stringify(body)) }

function resolve(ref) {
  const c = charges.get(ref)
  if (!c) return { status: 'error', message: 'Cobro desconocido' }
  if (c.cancelled) return { status: 'declined', message: 'Cancelado en la caja' }
  return Date.now() < c.readyAt ? { status: 'pending' } : c.result
}

createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  if (req.method !== 'POST' || req.url !== '/terminal') { res.writeHead(404, cors); return res.end() }
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 10_000) req.destroy() })
  req.on('end', () => {
    let b
    try { b = JSON.parse(raw) } catch { return send(res, { status: 'error', message: 'JSON inválido' }) }
    const ref = String(b.reference ?? '')
    if (b.action === 'charge') {
      if (!charges.has(ref)) {
        const amount = Number(b.amount)
        const result = !(amount > 0) ? { status: 'error', message: 'Monto inválido' }
          : amount % 2 === 0 ? { status: 'approved', authCode: String(randomInt(100000, 999999)), last4: '4242', brand: 'Visa' }
          : { status: 'declined', message: 'Transacción rechazada (monto impar en el simulador)' }
        charges.set(ref, { result, readyAt: Date.now() + (amount > 1_000_000 ? 4000 : 0) })
        console.log(`[mock] charge ${ref} ${amount} → ${result.status}`)
      }
      return send(res, resolve(ref))
    }
    if (b.action === 'status') return send(res, resolve(ref))
    if (b.action === 'cancel') { const c = charges.get(ref); if (c) c.cancelled = true; return send(res, { status: 'declined', message: 'Cancelado' }) }
    send(res, { status: 'error', message: 'Acción desconocida' })
  })
}).listen(port, '127.0.0.1', () => console.log(`Agente de datáfono de prueba en http://localhost:${port}/terminal`))
