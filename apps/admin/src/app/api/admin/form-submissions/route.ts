/**
 * HU-321 · Bandeja de envíos de formularios (leads).
 *   GET   ?status=new|read|archived|all&form=&format=csv  → listado o CSV
 *   PATCH { ids: number[], status }                     → marcar leído/archivado
 * Gated por la sección "clientes".
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { listFormSubmissions, setFormSubmissionStatus, submissionsToCsv, logAudit, type FormStatus } from '@merkiai/database'

const STATUSES = ['new', 'read', 'archived'] as const

async function guard() {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'clientes')) return null
  return { user, db: getAdminDb(user.tenantId) }
}

export async function GET(req: NextRequest) {
  const g = await guard()
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const sp = new URL(req.url).searchParams
  const st = sp.get('status')
  const status = st === 'all' || (STATUSES as readonly string[]).includes(st ?? '') ? (st as FormStatus | 'all') : undefined
  const formName = sp.get('form') || undefined
  if (sp.get('format') === 'csv') {
    const { rows } = await listFormSubmissions(g.db, { status: status ?? 'all', formName, limit: 500 })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'data.export', entity: 'form_submissions', summary: `Exportó ${rows.length} envíos de formularios` })
    return new Response('﻿' + submissionsToCsv(rows), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="formularios-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' },
    })
  }
  const offset = Math.max(0, Number(sp.get('offset') ?? 0) || 0)
  return NextResponse.json(await listFormSubmissions(g.db, { status, formName, offset, limit: 50 }))
}

export async function PATCH(req: NextRequest) {
  const g = await guard()
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 200) : []
  if (!ids.length || !(STATUSES as readonly string[]).includes(b.status)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  await setFormSubmissionStatus(g.db, ids, b.status as FormStatus)
  return NextResponse.json({ ok: true })
}
