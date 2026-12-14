import { test } from 'node:test'
import assert from 'node:assert/strict'
import { protectionFor, CHECKS } from '../setup-branch-protection.mjs'

test('develop exige CI, RLS y el gate E2E antes de integrar', () => {
  const p = protectionFor('develop')
  assert.deepEqual(p.required_status_checks.contexts, [CHECKS.ci, CHECKS.rls, CHECKS.e2e])
  assert.equal(p.required_status_checks.strict, true)
  assert.equal(p.allow_force_pushes, false)
})

test('main además exige aprobación y la infraestructura', () => {
  const p = protectionFor('main')
  assert.ok(p.required_status_checks.contexts.includes(CHECKS.infra))
  assert.ok(p.required_status_checks.contexts.includes(CHECKS.e2e))
  assert.equal(p.required_pull_request_reviews.required_approving_review_count, 1)
})

test('rama desconocida falla', () => {
  assert.throws(() => protectionFor('feature/x'))
})
