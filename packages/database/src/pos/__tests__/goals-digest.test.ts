import { goalsDigestDue, previousGoalPeriod, renderAdvisorGoalDigest, renderSupervisorGoalDigest, normalizeOperatorEmail, normalizePosSettings } from '../domain'

// Fechas a mediodía en Bogotá (UTC-5) para no depender de la zona del equipo.
const at = (d: string) => new Date(`${d}T17:00:00Z`)
const money = (n: number) => `$${n}`

describe('HU-526 · cuándo se envía el resumen', () => {
  it('apagado por defecto y nunca se envía si está apagado', () => {
    expect(normalizePosSettings(null).goalsDigest).toBe(false)
    expect(goalsDigestDue(false, null, at('2026-12-07'))).toBeNull()
  })
  it('los lunes envía el avance del mes, una vez por semana', () => {
    expect(goalsDigestDue(true, '2026-11-30T17:00:00Z', at('2026-12-14'))).toEqual({ period: '2026-12', final: false })
    expect(goalsDigestDue(true, '2026-12-14T12:00:00Z', at('2026-12-14'))).toBeNull() // ya salió hoy
    expect(goalsDigestDue(true, '2026-12-14T12:00:00Z', at('2026-12-16'))).toBeNull() // miércoles
  })
  it('la primera corrida del mes envía el cierre del mes anterior', () => {
    expect(goalsDigestDue(true, '2026-11-23T17:00:00Z', at('2026-12-01'))).toEqual({ period: '2026-11', final: true })
    expect(goalsDigestDue(true, '2026-12-01T17:00:00Z', at('2026-12-02'))).toBeNull() // ya se envió este mes
    expect(goalsDigestDue(true, null, at('2027-01-03'))).toEqual({ period: '2026-12', final: true })
  })
  it('un lunes de la primera semana ya con cierre enviado vuelve al avance semanal', () => {
    // 2026-12-01 martes (cierre) → lunes 2026-12-07: avance de diciembre
    expect(goalsDigestDue(true, '2026-12-01T17:00:00Z', at('2026-12-07'))).toEqual({ period: '2026-12', final: false })
  })
  it('mes anterior cruza el año', () => {
    expect(previousGoalPeriod('2027-01')).toBe('2026-12')
  })
})

describe('HU-526 · contenido de los correos', () => {
  const row = { operatorName: 'Ana <b>', target: 1000, net: 600, tickets: 7, progressPct: 60, achieved: false, earned: 30, bonus: 0 }
  it('asesor: avance, lo que falta y comisión; escapa el nombre', () => {
    const m = renderAdvisorGoalDigest({ storeName: 'Tienda', period: '2026-12', final: false, row, money })
    expect(m.subject).toBe('Tu avance de diciembre de 2026: 60% de la meta')
    expect(m.html).toContain('Ana &lt;b&gt;')
    expect(m.html).not.toContain('<b>')
    expect(m.html).toContain('te faltan <strong>$400</strong>')
    expect(m.html).toContain('$30')
  })
  it('asesor: el cierre habla en pasado y celebra la meta', () => {
    const m = renderAdvisorGoalDigest({ storeName: 'T', period: '2026-11', final: true, row: { ...row, net: 1200, progressPct: 120, achieved: true, bonus: 10 }, money })
    expect(m.subject).toContain('Tu resultado de noviembre de 2026')
    expect(m.html).toContain('¡meta cumplida!')
    expect(m.html).toContain('incluye bono $10')
  })
  it('supervisor: sedes y asesores ordenados por avance', () => {
    const m = renderSupervisorGoalDigest({ storeName: 'T', period: '2026-12', final: false, money,
      locations: [{ locationName: 'Centro', target: 5000, net: 2500, progressPct: 50, achieved: false }],
      advisors: [{ operatorName: 'Luis', target: 1000, net: 200, progressPct: 20, achieved: false, earned: 10 }, { operatorName: 'Ana', target: 1000, net: 900, progressPct: 90, achieved: false, earned: 45 }] })
    expect(m.subject).toBe('Avance de metas de diciembre de 2026')
    expect(m.html.indexOf('Ana')).toBeLessThan(m.html.indexOf('Luis'))
    expect(m.html).toContain('Centro')
  })
  it('correo del asesor opcional y validado', () => {
    expect(normalizeOperatorEmail('  ANA@X.co ')).toEqual({ ok: true, email: 'ana@x.co' })
    expect(normalizeOperatorEmail('')).toEqual({ ok: true, email: null })
    expect(normalizeOperatorEmail('malo').ok).toBe(false)
  })
})
