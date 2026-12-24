import { test, expect } from '@playwright/test'
import { adminApi } from '../lib/fixtures'

/**
 * HU-123/133 · respaldos del sitio contra el servidor real: crear un respaldo,
 * verlo en la lista, previsualizar su restauración (dryRun, sin escribir nada)
 * y borrarlo. Si falta la migración 129 o el bucket privado, se salta.
 */
test('respaldo: crear, previsualizar restauración y borrar', async () => {
  const admin = await adminApi()
  try {
    const created = await admin.post('/api/admin/site-backups')
    test.skip(!created.ok(), `No se pudo crear el respaldo en este ambiente (${created.status()}).`)
    const { backup } = await created.json() as { backup: { id: number } }

    const list = await (await admin.get('/api/admin/site-backups')).json() as { backups: Array<{ id: number }> }
    expect(list.backups.some((b) => b.id === backup.id)).toBeTruthy()

    const dry = await admin.post('/api/admin/site-import', { data: { backupId: backup.id, dryRun: true } })
    expect(dry.ok(), await dry.text()).toBeTruthy()
    const plan = await dry.json() as { plan: unknown; applied: number; errors: string[] }
    expect(plan.plan).toBeTruthy()
    expect(plan.applied, 'la previsualización no aplica nada').toBe(0)

    expect((await admin.delete(`/api/admin/site-backups/${backup.id}`)).ok()).toBeTruthy()
  } finally {
    await admin.dispose()
  }
})
