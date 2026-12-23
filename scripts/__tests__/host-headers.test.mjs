import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findUnkeyedHeaderReads, UNKEYED } from '../check-host-headers.mjs'
import { UNKEYED_HEADERS, headerValue } from '../cache-poisoning-probe.mjs'

test('HU-520 · ninguna app lee cabeceras fuera de la llave de caché', () => {
  assert.deepEqual(findUnkeyedHeaderReads(), [])
})

test('HU-520 · el guard detecta las cabeceras peligrosas y no x-forwarded-for', () => {
  assert.ok(UNKEYED.test("h.get('x-forwarded-host')"))
  assert.ok(UNKEYED.test('req.headers.get("X-Original-URL")'))
  assert.ok(!UNKEYED.test("req.headers.get('x-forwarded-for')"))
})

test('HU-520 · la prueba de staging cubre host, protocolo, reescritura e idioma', () => {
  for (const h of ['x-forwarded-host', 'forwarded', 'x-forwarded-proto', 'x-original-url', 'accept-language', 'cookie']) assert.ok(UNKEYED_HEADERS.includes(h))
  assert.equal(headerValue('x-forwarded-host', 'abc'), 'abc.invalid')
  assert.equal(headerValue('forwarded', 'abc'), 'host=abc.invalid;proto=http')
})
