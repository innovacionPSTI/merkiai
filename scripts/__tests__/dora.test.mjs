import { test } from 'node:test'
import assert from 'node:assert/strict'
import { median, leadTimeHours, changeFailureRate, timeToRestoreHours, doraBands, doraReport, markFailures, parseRevert, workflowStats, cacheHitRatio, latencyStats } from '../lib/dora.mjs'

const d = (sha, at, failed = false) => ({ sha, at, failed })

test('mediana y tiempo de entrega', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([]), null)
  const lt = leadTimeHours([
    { sha: 'a', committedAt: '2026-01-01T00:00:00Z', deployedAt: '2026-01-01T02:00:00Z' },
    { sha: 'b', committedAt: '2026-01-01T00:00:00Z', deployedAt: '2026-01-02T00:00:00Z' },
    { sha: 'c', committedAt: '2026-01-03T00:00:00Z', deployedAt: '2026-01-02T00:00:00Z' },
  ])
  assert.deepEqual(lt, { count: 2, median: 13, p90: 24 })
})

test('tasa de fallo y tiempo de restauración', () => {
  const deps = [d('1', '2026-01-01T00:00:00Z'), d('2', '2026-01-02T00:00:00Z', true), d('3', '2026-01-02T03:00:00Z'), d('4', '2026-01-05T00:00:00Z')]
  assert.equal(changeFailureRate(deps), 0.25)
  assert.deepEqual(timeToRestoreHours(deps), { incidents: 1, median: 3, p90: 3 })
})

test('fallos por smoke o por reversión', () => {
  assert.deepEqual(parseRevert('Revert "feat"\n\nThis reverts commit abc1234def.'), { revertsSha: 'abc1234def' })
  assert.equal(parseRevert('feat: x'), null)
  const marked = markFailures([d('abc1234def', '2026-01-01T00:00:00Z'), d('fff0000', '2026-01-02T00:00:00Z'), d('eee1111', '2026-01-03T00:00:00Z')], { failedSmokeShas: ['fff0000'], revertCommits: [{ revertsSha: 'abc1234def', at: '2026-01-01T05:00:00Z' }] })
  assert.deepEqual(marked.map((x) => x.failed), [true, true, false])
})

test('bandas DORA', () => {
  assert.deepEqual(doraBands({ deploysPerDay: 2, leadTimeMedianHours: 5, changeFailureRate: 0.03, timeToRestoreMedianHours: 0.5 }), { deploymentFrequency: 'elite', leadTime: 'elite', changeFailureRate: 'elite', timeToRestore: 'elite' })
  assert.deepEqual(doraBands({ deploysPerDay: 0.2, leadTimeMedianHours: 48, changeFailureRate: 0.12, timeToRestoreMedianHours: 30 }), { deploymentFrequency: 'high', leadTime: 'high', changeFailureRate: 'medium', timeToRestore: 'medium' })
  assert.deepEqual(doraBands({ deploysPerDay: null, leadTimeMedianHours: null, changeFailureRate: null, timeToRestoreMedianHours: null }), { deploymentFrequency: null, leadTime: null, changeFailureRate: null, timeToRestore: null })
})

test('informe completo', () => {
  const r = doraReport({ deploys: [d('1', '2026-01-01T00:00:00Z'), d('2', '2026-01-08T00:00:00Z')], changes: [{ committedAt: '2026-01-01T00:00:00Z', deployedAt: '2026-01-01T12:00:00Z' }], windowDays: 14 })
  assert.equal(r.deployments, 2)
  assert.equal(r.deploysPerDay, 1 / 7)
  assert.equal(r.bands.deploymentFrequency, 'high')
  assert.equal(r.bands.leadTime, 'elite')
})

test('indicadores por componente', () => {
  assert.deepEqual(workflowStats([{ conclusion: 'success', startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:10:00Z' }, { conclusion: 'failure', startedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:20:00Z' }, { conclusion: null }]), { runs: 2, successRate: 0.5, blocked: 1, durationMedianMin: 15 })
  assert.equal(cacheHitRatio([{ cacheStatus: 'hit', count: 80 }, { cacheStatus: 'miss', count: 15 }, { cacheStatus: 'dynamic', count: 5 }]), 0.8)
  assert.equal(cacheHitRatio([]), null)
  assert.deepEqual(latencyStats([10, 20, 30, 40, 100]), { samples: 5, p50: 30, p95: 100 })
})
