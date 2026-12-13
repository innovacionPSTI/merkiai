import {
  normalizePairingCode, isPairingCode, ticketSeqOf, thumbUrlFor, productInitials,
  computeSaleTotals, validateSalePayload, saleNeedsSupervisor, priceMismatches, ticketNumber, nextDevicePrefix,
  expectedByMethod, cashDifference, posAlerts, receiptLines, escposReceipt, ESCPOS_OPEN_DRAWER, isScannerBurst, searchCatalog, splitEvenly, applyModifierSelection, modifiersKey, canLogIn, normalizePosSettings, posSalesByDayAndMethod, DEFAULT_POS_SETTINGS, creditCheck, NON_CASH_TENDERS, exchangeCredit, exchangeSettlement, variantMatrix, groupByProduct, giftReceiptLines, CASHIER_TENDERS,
  type SalePayload, type PosCatalogItem,
} from '../domain'

const sale = (over: Partial<SalePayload> = {}): SalePayload => ({
  ticket: 'C01-000001', sessionRef: 's1', operatorId: 1, lines: [{ variantId: 1, name: 'Café', qty: 2, unitPrice: 5000, listPrice: 5000 }],
  discount: 0, tip: 0, tenders: [{ method: 'cash', amount: 20000 }], catalogVersion: 'v1', ...over,
})

describe('E25 · venta', () => {
  it('totales con cambio solo del efectivo, descuento topado y propina', () => {
    expect(computeSaleTotals(sale().lines, 0, 0, [{ method: 'cash', amount: 20000 }])).toMatchObject({ subtotal: 10000, total: 10000, change: 10000, due: 0 })
    expect(computeSaleTotals(sale().lines, 99999, 1000, [{ method: 'card_terminal', amount: 1000 }])).toMatchObject({ discount: 10000, total: 1000, change: 0 })
    expect(computeSaleTotals([{ qty: 1, unitPrice: 100, modifiers: [{ name: 'Extra', priceDelta: 20 }] }], 0, 0, [{ method: 'card_terminal', amount: 50 }, { method: 'cash', amount: 100 }])).toMatchObject({ total: 120, change: 30 })
  })
  it('valida la forma: líneas, medios, tiquete y pago completo', () => {
    expect(validateSalePayload(sale())).toBeNull()
    expect(validateSalePayload(sale({ lines: [] }))).toMatch(/líneas/)
    expect(validateSalePayload(sale({ ticket: 'x' }))).toMatch(/tiquete/)
    expect(validateSalePayload(sale({ tenders: [{ method: 'cash', amount: 5000 }] }))).toMatch(/incompleto/)
    expect(validateSalePayload(sale({ tenders: [{ method: 'bitcoin' as never, amount: 20000 }] }))).toMatch(/medio/)
  })
  it('supervisor: descuento sobre el umbral o precio por debajo de lista', () => {
    expect(saleNeedsSupervisor(sale({ discount: 500 }), 10)).toEqual([])
    expect(saleNeedsSupervisor(sale({ discount: 2000 }), 10)).toEqual(['discount'])
    expect(saleNeedsSupervisor(sale({ lines: [{ variantId: 1, name: 'x', qty: 1, unitPrice: 10, listPrice: 20 }] }), 10)).toEqual(['price_override'])
  })
  it('diferencias de precio contra el servidor', () => {
    expect(priceMismatches(sale().lines, new Map([[1, 5000]]))).toEqual([])
    expect(priceMismatches(sale().lines, new Map([[1, 5500]]))).toEqual([1])
    expect(priceMismatches(sale().lines, new Map())).toEqual([1])
  })
  it('numeración y prefijos', () => {
    expect(ticketNumber('C02', 15)).toBe('C02-000015')
    expect(nextDevicePrefix(['C01', 'c03'])).toBe('C02')
  })
})

describe('E25 · caja y alertas', () => {
  it('esperado y diferencia por medio', () => {
    const exp = expectedByMethod({ openingFloat: 100000, cashSales: 50000, changeGiven: 5000, cashIn: 0, cashOut: 10000, cashRefunds: 0, byMethod: { card_terminal: 80000 } })
    expect(exp).toEqual({ card_terminal: 80000, cash: 135000 })
    expect(cashDifference(exp, { cash: 134000, card_terminal: 80000 })).toEqual({ byMethod: { card_terminal: 0, cash: -1000 }, total: -1000 })
  })
  it('alertas: cola sin drenar, caja abierta, descuadre, sobreventa, precio y revocada con pendientes', () => {
    const now = Date.parse('2026-12-05T12:00:00Z')
    const a = posAlerts({
      now,
      devices: [
        { id: 1, name: 'C01', status: 'active', lastSeenAt: '2026-12-05T08:00:00Z', pendingEvents: 3 },
        { id: 2, name: 'C02', status: 'active', lastSeenAt: '2026-12-05T11:59:00Z', pendingEvents: 3 },
        { id: 3, name: 'C03', status: 'revoked', lastSeenAt: null, pendingEvents: 2 },
      ],
      openSessions: [{ id: 9, deviceName: 'C01', openedAt: '2026-12-04T10:00:00Z' }],
      closedSessions: [{ id: 8, deviceName: 'C02', closedAt: '2026-12-05T10:00:00Z', difference: -500 }, { id: 7, deviceName: 'C02', closedAt: '2026-12-05T10:00:00Z', difference: 0 }],
      flaggedOrders: [{ id: 5, ticket: 'C01-000009', flags: ['oversold', 'price_mismatch'] }],
    })
    expect(a.map((x) => x.kind).sort()).toEqual(['cash_difference', 'offline_queue', 'oversold', 'price_mismatch', 'revoked_pending', 'session_open'])
  })
})

describe('E25 · recibo y periféricos', () => {
  it('recibo de ancho fijo y bytes ESC/POS con cajón', () => {
    const lines = receiptLines({ storeName: 'Tienda Ñandú', locationName: 'Centro', ticket: 'C01-000001', date: '2026-12-05 10:00', operator: 'Ana',
      lines: [{ name: 'Café de origen especial', qty: 2, amount: 10000 }], totals: computeSaleTotals(sale().lines, 0, 0, sale().tenders), tenders: sale().tenders, footer: 'Gracias', money: (n) => `$${n}` }, 32)
    expect(lines.every((l) => l.length <= 32)).toBe(true)
    expect(lines.some((l) => l.startsWith('TOTAL'))).toBe(true)
    expect(lines.some((l) => l.startsWith('Cambio'))).toBe(true)
    const bytes = escposReceipt(lines, { openDrawer: true })
    expect([...bytes.slice(0, 2)]).toEqual([0x1b, 0x40])
    expect([...bytes.slice(-5)]).toEqual(ESCPOS_OPEN_DRAWER)
    expect([...bytes].every((b) => b < 256)).toBe(true)
  })
  it('detecta lecturas del escáner (rápidas y con Enter) y no el tecleo humano', () => {
    const fast = [...'7701234567890'].map((k, i) => ({ key: k, t: i * 10 })).concat({ key: 'Enter', t: 140 })
    expect(isScannerBurst(fast)).toBe('7701234567890')
    const slow = [...'7701234'].map((k, i) => ({ key: k, t: i * 150 })).concat({ key: 'Enter', t: 1200 })
    expect(isScannerBurst(slow)).toBeNull()
  })
  it('búsqueda: código exacto o términos sin tildes', () => {
    const items = [{ variantId: 1, productId: 1, name: 'Café Tostado', variantLabel: '500 g', sku: 'CAF500', barcode: '770001', price: 1, stock: 1, allowBackorder: false, category: 'Café', image: null }] as PosCatalogItem[]
    expect(searchCatalog(items, '770001')).toHaveLength(1)
    expect(searchCatalog(items, 'cafe 500')).toHaveLength(1)
    expect(searchCatalog(items, 'té')).toHaveLength(0)
  })
  it('división de cuenta', () => {
    expect(splitEvenly(100, 3)).toEqual([33.33, 33.33, 33.34])
    expect(splitEvenly(10000, 4, 0)).toEqual([2500, 2500, 2500, 2500])
  })
})

describe('retail (HU-480…484)', () => {
  const item = (variantId: number, options: Record<string, string> | null, stock = 1) => ({ variantId, productId: 7, name: 'Tenis', variantLabel: Object.values(options ?? {}).join(' / '), sku: `S${variantId}`, barcode: `S${variantId}`, price: 100, stock, allowBackorder: false, category: null, image: null, options })

  it('crédito de cambio: prorratea el descuento global y topa a lo disponible', () => {
    const sale = { lines: [{ variantId: 1, qty: 2, price: 100 }, { variantId: 2, qty: 1, price: 50 }], total: 225 } // 10 % de descuento
    expect(exchangeCredit(sale, [{ variantId: 1, qty: 1 }], 0)).toBe(90)
    expect(exchangeCredit(sale, [{ variantId: 1, qty: 5 }], 0)).toBe(180) // no más de lo vendido
    expect(exchangeCredit({ ...sale, refunded: 200 }, [{ variantId: 1, qty: 2 }], 0)).toBe(25) // lo que queda
    expect(exchangeCredit({ ...sale, tip: 25, total: 250 }, [{ variantId: 2, qty: 1 }], 0)).toBe(45) // la propina no cuenta como crédito
  })

  it('liquidación: cobra la diferencia o deja saldo a favor', () => {
    expect(exchangeSettlement(90, 150, 0)).toEqual({ applied: 90, due: 60, leftover: 0 })
    expect(exchangeSettlement(90, 60, 0)).toEqual({ applied: 60, due: 0, leftover: 30 })
  })

  it('matriz talla × color; con un atributo, una fila; sin atributos, por etiqueta', () => {
    const vs = [item(1, { Talla: '40', Color: 'Negro' }), item(2, { Talla: '38', Color: 'Negro' }), item(3, { Talla: '40', Color: 'Blanco' }), item(4, { Talla: '39', Color: 'Blanco' })]
    const m = variantMatrix(vs)
    expect(m.rowKey).toBe('Talla')
    expect(m.rows).toEqual(['38', '39', '40'])
    expect(m.cols).toEqual(['Negro', 'Blanco'])
    expect(m.cell.get('40||Blanco')?.variantId).toBe(3)
    expect(m.cell.get('38||Blanco')).toBeUndefined()
    const one = variantMatrix([item(1, { Talla: 'S' }), item(2, { Talla: 'M' })])
    expect(one.colKey).toBeNull()
    expect(one.cell.get('M||')?.variantId).toBe(2)
    expect(variantMatrix([item(9, null)]).rows).toEqual([''].map(() => 'Tenis'))
  })

  it('agrupa por producto y arma el recibo de regalo sin precios', () => {
    expect(groupByProduct([item(1, null), item(2, null)])).toHaveLength(1)
    const g = giftReceiptLines({ storeName: 'Tienda', locationName: 'Centro', ticket: 'C01-000009', date: '1/1/2027', lines: [{ name: 'Tenis 40', qty: 1 }] }, 32)
    expect(g.join('\n')).toContain('RECIBO DE REGALO')
    expect(g.join('\n')).not.toMatch(/\$|100/)
  })

  it('el crédito por cambio no se ofrece al cajero', () => {
    expect(CASHIER_TENDERS).not.toContain('exchange_credit')
  })
})

describe('cartera en la caja (HU-457)', () => {
  it('cupo: sin cupo no limita; con cupo compara contra lo disponible', () => {
    expect(creditCheck(500, 10_000, null)).toEqual({ ok: true, available: null })
    expect(creditCheck(600, 400, 1000)).toEqual({ ok: true, available: 400 })
    expect(creditCheck(600, 401, 1000)).toEqual({ ok: false, available: 400 })
    expect(creditCheck(1500, 1, 1000).available).toBe(0)
  })
  it('crédito y crédito por cambio no son dinero del arqueo', () => {
    expect(NON_CASH_TENDERS).toEqual(expect.arrayContaining(['credit', 'exchange_credit', 'gift_card', 'store_credit']))
    expect(CASHIER_TENDERS).not.toContain('gift_card')
    expect(CASHIER_TENDERS).not.toContain('credit')
  })
})

describe('administración del POS (HU-486/487)', () => {
  it('configuración: valores por defecto, límites y limpieza', () => {
    expect(normalizePosSettings(null)).toEqual(DEFAULT_POS_SETTINGS)
    const s = normalizePosSettings({ maxDiscountPct: 150, lockAfterMinutes: 0, maxPinAttempts: 99, customerRetentionMonths: 6, receiptHeader: '  NIT 900.123\nCalle 1  ', receiptFooter: '', tipPercents: [10, 5, 5, 80, -1], alertOfflineMinutes: 1, alertSessionHours: 8 })
    expect(s).toMatchObject({ maxDiscountPct: 100, lockAfterMinutes: 1, maxPinAttempts: 20, customerRetentionMonths: 6, receiptFooter: 'Gracias por tu compra', tipPercents: [5, 10], alertOfflineMinutes: 10, alertSessionHours: 8 })
    expect(s.receiptHeader).toBe('NIT 900.123\nCalle 1')
  })
  it('reporte: por día y medio, el cambio se descuenta del efectivo', () => {
    const rows = posSalesByDayAndMethod([
      { createdAt: '2026-12-01T10:00:00Z', method: 'cash', amount: 50000, change: 5000, orderId: 1 },
      { createdAt: '2026-12-01T11:00:00Z', method: 'card_terminal', amount: 30000, change: 0, orderId: 2 },
      { createdAt: '2026-12-01T12:00:00Z', method: 'cash', amount: 10000, change: 0, orderId: 2 },
      { createdAt: '2026-12-02T09:00:00Z', method: 'cash', amount: 20000, change: 0, orderId: 3 },
    ], 0)
    expect(rows).toEqual([
      { date: '2026-12-01', method: 'card_terminal', amount: 30000, tickets: 1 },
      { date: '2026-12-01', method: 'cash', amount: 55000, tickets: 2 },
      { date: '2026-12-02', method: 'cash', amount: 20000, tickets: 1 },
    ])
  })
})

describe('caja: turnos, asesores y modificadores (HU-489…491)', () => {
  const groups = [
    { id: 1, name: 'Tamaño', min: 1, max: 1, required: true, options: [{ id: 10, name: 'Pequeño', priceDelta: 0 }, { id: 11, name: 'Grande', priceDelta: 2000 }] },
    { id: 2, name: 'Adiciones', min: 0, max: 2, required: false, options: [{ id: 20, name: 'Queso', priceDelta: 1500 }, { id: 21, name: 'Tocineta', priceDelta: 2500 }, { id: 22, name: 'Huevo', priceDelta: 1000 }] },
  ]
  it('valida obligatorios y máximos y devuelve los modificadores en orden', () => {
    expect(applyModifierSelection(groups, [20]).error).toMatch(/Tamaño/)
    expect(applyModifierSelection(groups, [11, 20, 21, 22]).error).toMatch(/máximo 2/)
    expect(applyModifierSelection(groups, [21, 11]).modifiers).toEqual([{ id: 11, name: 'Grande', priceDelta: 2000 }, { id: 21, name: 'Tocineta', priceDelta: 2500 }])
  })
  it('líneas con los mismos modificadores se agrupan sin importar el orden', () => {
    expect(modifiersKey([{ id: 2, name: 'b' }, { id: 1, name: 'a' }])).toBe(modifiersKey([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]))
    expect(modifiersKey(undefined)).toBe('')
  })
  it('los asesores no entran a la caja', () => {
    expect(canLogIn({ role: 'seller' })).toBe(false)
    expect(canLogIn({ role: 'cashier' })).toBe(true)
  })
  it('configuración: conteo a ciegas y cierre con supervisor', () => {
    expect(normalizePosSettings({ blindCount: true, closeRequiresSupervisor: true })).toMatchObject({ blindCount: true, closeRequiresSupervisor: true })
    expect(normalizePosSettings({})).toMatchObject({ blindCount: false, closeRequiresSupervisor: false })
  })
})

describe('código de emparejamiento', () => {
  const hex = '0123456789abcdef0123456789abcdef'
  it('normaliza espacios y mayúsculas', () => {
    expect(normalizePairingCode(`  mkp-${hex.toUpperCase()}-k7p3x9qm \n`)).toBe(`MKP-${hex}-K7P3X9QM`)
  })
  it('valida el formato completo', () => {
    expect(isPairingCode(`MKP-${hex}-K7P3X9QM`)).toBe(true)
    expect(isPairingCode('1234567890')).toBe(false)
    expect(isPairingCode(`MKP-${hex}-K7P3X9Q`)).toBe(false)
    expect(isPairingCode(`MKP-${hex}-K7P3X9Q1`)).toBe(false) // 1 no está en el alfabeto
  })
})

describe('HU-493 · consecutivo de tiquete', () => {
  it('extrae el número del tiquete de la caja', () => {
    expect(ticketSeqOf('C01', 'C01-000123')).toBe(123)
    expect(ticketSeqOf('C01', 'C02-000123')).toBe(0)
    expect(ticketSeqOf('C01', null)).toBe(0)
    expect(ticketSeqOf('C01', 'C01-abc')).toBe(0)
  })
})

describe('HU-494 · emparejamiento endurecido', () => {
  it('alerta de caja pendiente de aprobación y de bloqueo del emparejamiento', () => {
    const a = posAlerts({
      now: Date.parse('2026-12-10T12:00:00Z'), openSessions: [], closedSessions: [], flaggedOrders: [],
      devices: [{ id: 3, name: 'Caja 3', status: 'awaiting_approval', lastSeenAt: null, pendingEvents: 0 }],
      pairingLocks: [{ at: '2026-12-10T10:00:00Z' }, { at: '2026-12-10T11:30:00Z' }],
    })
    expect(a.map((x) => x.kind)).toEqual(['device_awaiting', 'pairing_locked'])
    expect(a[1].message).toContain('2026-12-10 11:30')
  })
  it('aprobar cajas nuevas: apagado por defecto y se normaliza', () => {
    expect(normalizePosSettings(null).approveNewDevices).toBe(false)
    expect(normalizePosSettings({ approveNewDevices: true }).approveNewDevices).toBe(true)
  })
})

describe('HU-497 · miniaturas del catálogo', () => {
  it('URL de miniatura junto al original; sin imagen → null', () => {
    expect(thumbUrlFor('https://x.supabase.co/storage/v1/object/public/products/t/1-a.jpg')).toBe('https://x.supabase.co/storage/v1/object/public/products/t/1-a.jpg.thumb.webp')
    expect(thumbUrlFor('https://cdn.x/a.png?v=2')).toBe('https://cdn.x/a.png.thumb.webp')
    expect(thumbUrlFor('https://cdn.x/a.jpg.thumb.webp')).toBe('https://cdn.x/a.jpg.thumb.webp')
    expect(thumbUrlFor('http://inseguro/a.jpg')).toBeNull()
    expect(thumbUrlFor('https://cdn.x/archivo.pdf')).toBeNull()
    expect(thumbUrlFor(null)).toBeNull()
  })
  it('iniciales del producto', () => {
    expect(productInitials('Café de origen')).toBe('CO')
    expect(productInitials('Tinto')).toBe('T')
    expect(productInitials('Cerveza 330 ml')).toBe('C3')
  })
})

// ── HU-499 / HU-500 · promociones, cupón y puntos en la caja ─────────────────
import { computePosBenefits, posCouponAmount, benefitsMismatch, saleNeedsSupervisor as needsSup, loyaltyBase, posPointsEarned, pointsToCover, receiptLines as rLines } from '../domain'

describe('HU-499 · beneficios en la caja', () => {
  const promo = (o: Record<string, unknown>) => ({ id: 1, name: '10% café', type: 'category_percent', config: { category_id: 7, percent: 10 }, active: true, priority: 1, combinable: true, starts_at: null, ends_at: null, ...o }) as never
  const items = new Map([[1, { productId: 10, categoryId: 7 }], [2, { productId: 20, categoryId: 8 }]])
  const lines = [{ variantId: 1, qty: 2, unitPrice: 10000 }, { variantId: 2, qty: 1, unitPrice: 5000 }]

  it('aplica la promoción por categoría con el mismo motor de la tienda', () => {
    const b = computePosBenefits(lines, (id) => items.get(id), [promo({})], null, 0)
    expect(b.promotions).toEqual([{ promotionId: 1, name: '10% café', amount: 2000 }])
    expect(b.total).toBe(2000)
  })
  it('ignora promociones vencidas', () => {
    const b = computePosBenefits(lines, (id) => items.get(id), [promo({ ends_at: '2000-01-01T00:00:00Z' })], null, 0)
    expect(b.total).toBe(0)
  })
  it('cupón sobre el subtotal, con mínimo y tope', () => {
    expect(posCouponAmount({ code: 'X', type: 'percentage', value: 10, minOrderAmount: 0 }, 25000, 0)).toBe(2500)
    expect(posCouponAmount({ code: 'X', type: 'fixed', value: 99999, minOrderAmount: 0 }, 25000, 0)).toBe(25000)
    const b = computePosBenefits(lines, (id) => items.get(id), [], { code: 'X', type: 'fixed', value: 5000, minOrderAmount: 30000 }, 0)
    expect(b.coupon).toBeNull()
    expect(b.couponBelowMin).toBe(true)
  })
  it('promoción + cupón nunca superan el subtotal', () => {
    const b = computePosBenefits(lines, (id) => items.get(id), [promo({ type: 'cart_percent', config: { percent: 90 } })], { code: 'X', type: 'percentage', value: 50, minOrderAmount: 0 }, 0)
    expect(b.total).toBe(25000)
  })
  it('el descuento automático no pide supervisor; el manual sí', () => {
    const base = { lines: [{ variantId: 1, name: 'a', qty: 1, unitPrice: 10000, listPrice: 10000 }] }
    expect(needsSup({ ...base, discount: 5000, promotions: [{ promotionId: 1, name: 'p', amount: 5000 }] }, 10)).toEqual([])
    expect(needsSup({ ...base, discount: 7000, promotions: [{ promotionId: 1, name: 'p', amount: 5000 }] }, 10)).toEqual(['discount'])
  })
  it('marca diferencias con el servidor', () => {
    expect(benefitsMismatch({ promotions: [{ promotionId: 1, name: 'p', amount: 2000 }] }, { promotions: 2000, coupon: null })).toEqual([])
    expect(benefitsMismatch({ promotions: [{ promotionId: 1, name: 'p', amount: 2000 }], coupon: { code: 'X', amount: 100 } }, { promotions: 0, coupon: null })).toEqual(['promo_mismatch', 'coupon_mismatch'])
  })
  it('el recibo separa promociones, cupón y descuento manual', () => {
    const out = rLines({ storeName: 'T', locationName: 'S', ticket: 'A-1', date: 'd', operator: 'o', lines: [{ name: 'x', qty: 1, amount: 10000 }],
      totals: { subtotal: 10000, discount: 3000, tip: 0, total: 7000, paid: 7000, change: 0, due: 0 }, tenders: [{ method: 'cash', amount: 7000 }], money: String,
      benefits: [{ label: 'Promo', amount: 2000 }], pointsEarned: 7 }, 32).join('\n')
    expect(out).toMatch(/Promo +-2000/)
    expect(out).toMatch(/Descuento +-1000/)
    expect(out).toMatch(/Puntos ganados +7/)
  })
})

describe('HU-500 · puntos en la caja', () => {
  it('la base excluye propina y lo pagado con saldo de la tienda', () => {
    expect(loyaltyBase(60000, 5000, [{ method: 'cash', amount: 40000 }, { method: 'store_credit', amount: 20000, reference: 'k' }])).toBe(35000)
    expect(posPointsEarned(35000, { spendPerPoint: 1000 })).toBe(35)
    expect(posPointsEarned(35000, null)).toBe(0)
  })
  it('canje: cubre lo que falta respetando saldo y mínimo', () => {
    const l = { spendPerPoint: 1000, pointValue: 10, minRedeemPoints: 100 }
    expect(pointsToCover(5000, 1000, l)).toBe(500)
    expect(pointsToCover(5000, 300, l)).toBe(300)
    expect(pointsToCover(500, 300, l)).toBe(100)
    expect(pointsToCover(5000, 50, l)).toBe(0)
  })
})

// ── HU-501/504/507/509 ───────────────────────────────────────────────────────
import { summarizeCustomerOrders, whatsappReceiptLink } from '../domain'
import { code128Values, code128Modules, code128Svg, expandLabels, isCode128Text } from '../barcode'

describe('HU-509 · Code 128', () => {
  it('codifica "Wikipedia" en juego B con su dígito de control', () => {
    expect(code128Values('Wikipedia')).toEqual([104, 55, 73, 75, 73, 80, 69, 68, 73, 65, 88, 106])
  })
  it('usa juego C para números pares', () => {
    expect(code128Values('1234').slice(0, 3)).toEqual([105, 12, 34])
  })
  it('cambia a C en un tramo largo de dígitos', () => {
    const v = code128Values('AB123456')
    expect(v.slice(0, 3)).toEqual([104, 33, 34])
    expect(v).toContain(99)
  })
  it('cada símbolo mide 11 módulos (parada 13) + zonas mudas', () => {
    const n = code128Values('SKU-001').length
    expect(code128Modules('SKU-001')).toHaveLength(20 + (n - 1) * 11 + 13)
    expect(code128Svg('SKU-001')).toContain('<svg')
  })
  it('rechaza texto no imprimible y separa etiquetas sin código', () => {
    expect(isCode128Text('café')).toBe(false)
    const r = expandLabels([{ name: 'a', price: '$1', code: 'A1', copies: 3 }, { name: 'b', price: '$1', code: null, copies: 2 }])
    expect(r.labels).toHaveLength(3)
    expect(r.missing).toHaveLength(1)
  })
})

describe('HU-504 / HU-507', () => {
  it('resume el historial del cliente', () => {
    const s = summarizeCustomerOrders([
      { orderNumber: '1', channel: 'pos', createdAt: '2026-01-02', total: 100, items: [{ name: 'Café', label: null, qty: 2 }] },
      { orderNumber: '2', channel: 'web', createdAt: '2026-03-01', total: 50, items: [{ name: 'Café', label: null, qty: 1 }, { name: 'Taza', label: null, qty: 1 }] },
    ])
    expect(s).toEqual({ totalSpent: 150, ordersCount: 2, lastPurchaseAt: '2026-03-01', topItems: [{ name: 'Café', qty: 3 }, { name: 'Taza', qty: 1 }] })
  })
  it('arma el enlace de WhatsApp', () => {
    expect(whatsappReceiptLink('300 123 4567', 'Hola')).toBe('https://wa.me/573001234567?text=Hola')
    expect(whatsappReceiptLink('+52 55 1234 5678', 'x')).toBe('https://wa.me/525512345678?text=x')
    expect(whatsappReceiptLink('123', 'x')).toBeNull()
  })
})
