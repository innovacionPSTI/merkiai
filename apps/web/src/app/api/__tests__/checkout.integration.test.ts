/**
 * @jest-environment node
 */
/**
 * Integration tests — POST /api/checkout
 *
 * Modelo de pasarela única (active_provider), espejo de envíos:
 *   - Validación de entrada (400 si faltan campos)
 *   - Modo manual: active_provider = 'none' → pedido 'manual' pendiente, sin payment_url
 *   - Happy path: usa la pasarela activa del servidor y retorna payment_url
 *   - SEGURIDAD: el `payment_method` del cliente se ignora; manda active_provider
 *   - Fallo de DB: retorna 500
 *
 * Se mockea @merkiai/database (getActiveProvider + getPaymentGateway) y @/stack.
 */

import { NextRequest } from 'next/server'

// Mock DB layer — debe ir antes de los imports
jest.mock('@merkiai/database', () => ({
  // HU-439: funciones de datos reales sobre el cliente mock.
  ...(() => { const o = jest.requireActual('@merkiai/database'); const { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } = o; return { findOrderByNumber, updateOrderByNumber, patchOrderByNumber, patchOrderById, findCustomerIdByStackId, findCustomerIdByEmail, findCustomerIdForUser, saveCheckoutAddressIfNew, getVariantPrices, getVariantPricesWithCategory, getBundlePrices, clearRedemptionIdempotency, listCustomerAddresses, clearDefaultAddress, insertCustomerAddress, customerOwnsAddress, updateCustomerAddress, deleteCustomerAddress, findReceivableDocumentForPayment, getDocumentBalance } })(),
  createOrder: jest.fn(),
  getPaymentConfig: jest.fn(),
  getActiveProvider: jest.fn(),
  resolveActivePayment: jest.fn(),
  gatewayFromInstance: jest.fn(),
  getStockForVariants: jest.fn(),
  createServerClient: jest.fn(),
  reportError: jest.fn(),
  // HU-467 · funciones puras reales de multimoneda (contexto neutro = sin cambios).
  ...jest.requireActual('../../../../../../packages/database/src/queries/market-pricing'),
}))
// HU-467 · sin mercado en otra moneda: precios en la moneda base.
jest.mock('@/lib/request-pricing', () => {
  const mp = jest.requireActual('../../../../../../packages/database/src/queries/market-pricing')
  return { getApiPricing: jest.fn(async () => mp.basePricingContext('COP')) }
})

// Corta la cadena de imports ESM de @stackframe/stack (jose, export-to-csv, otp…)
jest.mock('@/stack', () => ({
  stackServerApp: { getUser: jest.fn().mockResolvedValue(null) },
}))

// HU-232: el checkout resuelve tenant + usa getMachineDb (RLS).
jest.mock('@/lib/tenant-context', () => ({ resolveTenant: jest.fn(async () => ({ tenantId: 't1' })) }))
// HU-297: el checkout recomputa el subtotal desde los precios de la BD
// (product_variants). El stub devuelve el precio de la variante 10 = 45000 para
// que el subtotal autoritativo coincida con el del fixture (2 × 45000 = 90000).
jest.mock('@/lib/machine-db', () => ({
  getMachineDb: jest.fn(() => ({
    from: () => ({
      select: () => ({
        in: async () => ({ data: [{ id: 10, price: 45000 }] }),
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  })),
}))

import { createOrder, getPaymentConfig, resolveActivePayment, gatewayFromInstance, getStockForVariants } from '@merkiai/database'
import { POST } from '../checkout/route'

const mockCreateOrder = createOrder as jest.MockedFunction<typeof createOrder>
const mockGetPaymentConfig = getPaymentConfig as jest.MockedFunction<typeof getPaymentConfig>
const mockResolveActivePayment = resolveActivePayment as jest.MockedFunction<typeof resolveActivePayment>
const mockGatewayFromInstance = gatewayFromInstance as jest.MockedFunction<typeof gatewayFromInstance>
const mockGetStockForVariants = getStockForVariants as jest.MockedFunction<typeof getStockForVariants>

// ─────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────
// IP única por request: el route aplica rate limiting (10 req/min por IP).
let ipCounter = 0
function makeRequest(body: object): NextRequest {
  ipCounter++
  return new NextRequest('http://localhost/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.0.0.${ipCounter}` },
    body: JSON.stringify(body),
  })
}

const validBody = {
  email: 'juan@example.com',
  name: 'Juan Pérez',
  phone: '3001234567',
  address: { address: 'Calle 93 #15-10', city: 'Bogotá', department: 'Cundinamarca', postal_code: '110221' },
  items: [
    { variant_id: 10, product_name: 'Café Huila', variant_label: '500g · Claro', price: 45000, qty: 2 },
  ],
  subtotal: 90000,
  shipping_cost: 8000,
  total: 98000,
  // El cliente puede mandar payment_method, pero el servidor lo ignora.
  payment_method: 'wompi',
}

const wompiConfig = {
  id: 1,
  active_provider: 'wompi',
  wompi_public_key: 'pub_test_abc123',
  wompi_integrity_secret: 'test_integrity_secret',
  mercadopago_access_token: 'TEST-mp-abc123',
}
const mpConfig  = { id: 1, active_provider: 'mercadopago', mercadopago_access_token: 'TEST-mp-abc123' }
const boldConfig = { id: 1, active_provider: 'bold', bold_api_key: 'bk', bold_secret_key: 'sk' }
const noneConfig = { id: 1, active_provider: 'none' }

const WOMPI_PAYMENT_URL = 'https://checkout.wompi.co/p/?public-key=pub_test_abc123&reference=ORD-0042'
const MP_SANDBOX_URL    = 'https://sandbox.mercadopago.com.co/checkout/v1/redirect?pref_id=pref-123'

// Replica la lógica real de getActiveProvider (fail-closed).
function realActiveProvider(config: { active_provider?: string; wompi_public_key?: string | null; wompi_integrity_secret?: string | null; mercadopago_access_token?: string | null; tucompra_merchant_id?: string | null; tucompra_secret_key?: string | null; bold_api_key?: string | null; bold_secret_key?: string | null }): string {
  switch (config.active_provider) {
    case 'wompi':       return config.wompi_public_key && config.wompi_integrity_secret ? 'wompi' : 'none'
    case 'mercadopago': return config.mercadopago_access_token ? 'mercadopago' : 'none'
    case 'tucompra':    return config.tucompra_merchant_id && config.tucompra_secret_key ? 'tucompra' : 'none'
    case 'bold':        return config.bold_api_key && config.bold_secret_key ? 'bold' : 'none'
    default:            return 'none'
  }
}

// Gateway falso: createPaymentUrl resuelve la URL de la pasarela activa.
function fakeGatewayFactory(method: string) {
  const url = method === 'mercadopago' ? MP_SANDBOX_URL : WOMPI_PAYMENT_URL
  return { createPaymentUrl: jest.fn().mockResolvedValue(url) }
}

// ADR-004: mapea un config legacy → credenciales genéricas (como legacyCredentials).
function credsFromConfig(provider: string, cfg: Record<string, unknown>) {
  switch (provider) {
    case 'wompi': return { credentials: { public_key: cfg.wompi_public_key, integrity_secret: cfg.wompi_integrity_secret, events_secret: cfg.wompi_events_secret }, settings: {} }
    case 'mercadopago': return { credentials: { access_token: cfg.mercadopago_access_token, public_key: cfg.mercadopago_public_key }, settings: {} }
    case 'bold': return { credentials: { api_key: cfg.bold_api_key, secret_key: cfg.bold_secret_key }, settings: { sandbox: cfg.bold_sandbox ?? true } }
    case 'tucompra': return { credentials: { user: cfg.tucompra_user, password: cfg.tucompra_password, terminal: cfg.tucompra_terminal }, settings: { api_url: cfg.tucompra_api_url, methods: cfg.tucompra_methods ?? [] } }
    default: return { credentials: {}, settings: {} }
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockGetPaymentConfig.mockResolvedValue(wompiConfig as never)
  mockGetStockForVariants.mockResolvedValue([]) // sin restricción de stock por defecto
  // El resolver deriva la pasarela activa del config mockeado (como el real).
  mockResolveActivePayment.mockImplementation(async () => {
    const cfg = (await mockGetPaymentConfig(undefined as never, undefined as never)) as Record<string, unknown> | null
    if (!cfg) return null
    const provider = realActiveProvider(cfg)
    if (provider === 'none') return null
    const { credentials, settings } = credsFromConfig(provider, cfg)
    return { provider, environment: 'test', credentials, settings, source: 'legacy' } as never
  })
  mockGatewayFromInstance.mockImplementation(((provider: string) => fakeGatewayFactory(provider)) as never)
})

// ─────────────────────────────────────────────
// HU-297 · pricing autoritativo (no se confía en montos del cliente)
// ─────────────────────────────────────────────
describe('POST /api/checkout — pricing autoritativo (HU-297)', () => {
  it('ignora price/subtotal/total manipulados y recomputa desde la BD', async () => {
    mockCreateOrder.mockResolvedValue({ id: 1, order_number: 'ORD-0042' } as never)
    // El cliente intenta pagar 1 en vez de 98000 (precio/subtotal/total alterados).
    const tampered = {
      ...validBody,
      items: [{ variant_id: 10, product_name: 'Café Huila', variant_label: '500g', price: 1, qty: 2 }],
      subtotal: 2,
      total: 1,
    }
    const res = await POST(makeRequest(tampered))
    expect(res.status).toBe(200)
    // El servidor recompone: 2 × 45000 (BD) = 90000 subtotal; + 8000 envío = 98000.
    expect(mockCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({ subtotal: 90000, total: 98000 }),
      expect.anything(),
    )
  })

  // HU-299 · el cliente no puede inyectar un descuento (promo/cupón) por el body.
  it('ignora un `discount` inyectado por el cliente (sin cupón ni promos)', async () => {
    mockCreateOrder.mockResolvedValue({ id: 1, order_number: 'ORD-0042' } as never)
    const res = await POST(makeRequest({ ...validBody, discount: 50000 }))
    expect(res.status).toBe(200)
    // Sin cupón válido ni promociones activas, el descuento es 0 y el total no baja.
    expect(mockCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({ discount: 0, total: 98000 }),
      expect.anything(),
    )
  })
})

// ─────────────────────────────────────────────
// Validación de entrada (400)
// ─────────────────────────────────────────────
describe('POST /api/checkout — validación', () => {
  it('retorna 400 si falta email', async () => {
    const res = await POST(makeRequest({ ...validBody, email: undefined }))
    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toMatch(/incompleto/i)
  })

  it('retorna 400 si falta name', async () => {
    expect((await POST(makeRequest({ ...validBody, name: undefined }))).status).toBe(400)
  })

  it('retorna 400 si falta address', async () => {
    expect((await POST(makeRequest({ ...validBody, address: undefined }))).status).toBe(400)
  })

  it('retorna 400 si items es un arreglo vacío', async () => {
    expect((await POST(makeRequest({ ...validBody, items: [] }))).status).toBe(400)
  })

  it('retorna 400 si items está ausente', async () => {
    expect((await POST(makeRequest({ ...validBody, items: undefined }))).status).toBe(400)
  })
})

// ─────────────────────────────────────────────
// Rate limiting (HU-062) — 429 tras 10 intentos por IP
// ─────────────────────────────────────────────
describe('POST /api/checkout — rate limiting', () => {
  it('retorna 429 al superar el límite (10) por IP en la ventana', async () => {
    mockCreateOrder.mockResolvedValue({ id: 1, order_number: 'ORD-0001' } as never)
    const ip = '203.0.113.77' // IP fija para acumular en el mismo cubo
    const req = () =>
      new NextRequest('http://localhost/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify(validBody),
      })

    for (let i = 0; i < 10; i++) {
      const r = await POST(req())
      expect(r.status).not.toBe(429) // las primeras 10 no se bloquean
    }
    const blocked = await POST(req())
    expect(blocked.status).toBe(429) // la 11ª supera el límite
  })
})

// ─────────────────────────────────────────────
// Stock (Épica 9)
// ─────────────────────────────────────────────
describe('POST /api/checkout — validación de stock', () => {
  it('retorna 409 si una variante no tiene stock suficiente y no permite backorder', async () => {
    mockGetStockForVariants.mockResolvedValueOnce([
      { variant_id: 10, stock: 1, allow_backorder: false },
    ])
    const res = await POST(makeRequest(validBody)) // qty 2 > stock 1
    expect(res.status).toBe(409)
    const data = await res.json()
    expect(data.items?.[0]).toMatchObject({ variant_id: 10, available: 1 })
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  it('permite comprar sin stock si el producto tiene allow_backorder', async () => {
    mockGetStockForVariants.mockResolvedValueOnce([
      { variant_id: 10, stock: 0, allow_backorder: true },
    ])
    mockCreateOrder.mockResolvedValueOnce({ id: 1, order_number: 'ORD-0001' } as never)
    const res = await POST(makeRequest(validBody))
    expect(res.status).toBe(200)
  })
})

// ─────────────────────────────────────────────
// Modo manual (active_provider = 'none')
// ─────────────────────────────────────────────
describe('POST /api/checkout — sin pasarela activa (manual)', () => {
  beforeEach(() => {
    mockGetPaymentConfig.mockResolvedValue(noneConfig as never)
  })

  it('crea el pedido como manual, sin payment_url, con flag manual', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 7, order_number: 'ORD-0007' } as never)

    const res = await POST(makeRequest(validBody))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.manual).toBe(true)
    expect(data.payment_url).toBeNull()
    expect(data.order_number).toBe('ORD-0007')
  })

  it('persiste payment_method = "manual"', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 7, order_number: 'ORD-0007' } as never)

    await POST(makeRequest(validBody))

    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'manual' }), expect.anything())
  })

  it('NO invoca ninguna pasarela de pago', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 7, order_number: 'ORD-0007' } as never)

    await POST(makeRequest(validBody))

    expect(mockGatewayFromInstance).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────
// Happy path (200) — pasarela activa
// ─────────────────────────────────────────────
describe('POST /api/checkout — happy path', () => {
  it('retorna order_number, order_id y payment_url con Wompi activo', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 42, order_number: 'ORD-0042', status: 'pending' } as never)

    const res = await POST(makeRequest(validBody))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.order_number).toBe('ORD-0042')
    expect(data.order_id).toBe(42)
    expect(data.payment_url).toBe(WOMPI_PAYMENT_URL)
  })

  it('persiste payment_method = pasarela activa (wompi)', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 1, order_number: 'ORD-0001' } as never)

    await POST(makeRequest(validBody))

    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'wompi' }), expect.anything())
    expect(mockGatewayFromInstance).toHaveBeenCalledWith('wompi', expect.anything(), expect.anything())
  })

  it('usa shipping_cost = 0 si no se proporciona', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 1, order_number: 'ORD-0001' } as never)

    await POST(makeRequest({ ...validBody, shipping_cost: undefined }))

    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ shipping_cost: 0 }), expect.anything())
  })

  it('devuelve una URL sandbox de MercadoPago cuando es la pasarela activa', async () => {
    mockGetPaymentConfig.mockResolvedValueOnce(mpConfig as never)
    mockCreateOrder.mockResolvedValueOnce({ id: 5, order_number: 'ORD-0005' } as never)

    const res = await POST(makeRequest({ ...validBody, payment_method: 'mercadopago' }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.payment_url).toContain('sandbox.mercadopago')
    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'mercadopago' }), expect.anything())
  })

  it('usa Bold cuando es la pasarela activa (payment_method = bold)', async () => {
    mockGetPaymentConfig.mockResolvedValueOnce(boldConfig as never)
    mockCreateOrder.mockResolvedValueOnce({ id: 6, order_number: 'ORD-0006' } as never)

    const res = await POST(makeRequest({ ...validBody, payment_method: 'wompi' })) // cliente miente
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.payment_url).toBeTruthy()
    expect(mockGatewayFromInstance).toHaveBeenCalledWith('bold', expect.anything(), expect.anything())
    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'bold' }), expect.anything())
  })
})

// ─────────────────────────────────────────────
// SEGURIDAD — el método del cliente NO manda
// ─────────────────────────────────────────────
describe('POST /api/checkout — seguridad (no bypass de pasarela)', () => {
  it('ignora el payment_method del cliente y usa la pasarela activa del servidor', async () => {
    // Servidor activo = wompi; el cliente intenta forzar mercadopago
    mockGetPaymentConfig.mockResolvedValue(wompiConfig as never)
    mockCreateOrder.mockResolvedValueOnce({ id: 9, order_number: 'ORD-0009' } as never)

    await POST(makeRequest({ ...validBody, payment_method: 'mercadopago' }))

    // Se usa wompi (activo en el servidor), NO mercadopago (enviado por el cliente)
    expect(mockGatewayFromInstance).toHaveBeenCalledWith('wompi', expect.anything(), expect.anything())
    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'wompi' }), expect.anything())
  })

  it('con active_provider="none" ignora payment_method="wompi" del cliente y crea pedido manual', async () => {
    mockGetPaymentConfig.mockResolvedValue(noneConfig as never)
    mockCreateOrder.mockResolvedValueOnce({ id: 10, order_number: 'ORD-0010' } as never)

    const res = await POST(makeRequest({ ...validBody, payment_method: 'wompi' }))
    const data = await res.json()

    expect(data.manual).toBe(true)
    expect(mockGatewayFromInstance).not.toHaveBeenCalled()
    expect(mockCreateOrder).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'manual' }), expect.anything())
  })
})

// ─────────────────────────────────────────────
// shipping_rate — transportadora elegida por el usuario
// ─────────────────────────────────────────────
describe('POST /api/checkout — shipping_rate', () => {
  it('pasa carrier_name y skydropx_rate_id a createOrder cuando se incluye shipping_rate', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 1, order_number: 'ORD-0001' } as never)

    await POST(makeRequest({
      ...validBody,
      shipping_rate: { id: 'rate-abc123', carrier_name: 'Servientrega', service_name: 'Estándar', days: 3, total_price: 12000 },
    }))

    expect(mockCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({ skydropx_rate_id: 'rate-abc123', carrier_name: 'Servientrega' }),
      expect.anything()
    )
  })

  it('pasa carrier_name=null cuando shipping_rate es null', async () => {
    mockCreateOrder.mockResolvedValueOnce({ id: 2, order_number: 'ORD-0002' } as never)

    await POST(makeRequest({ ...validBody, shipping_rate: null }))

    expect(mockCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({ skydropx_rate_id: null, carrier_name: null }),
      expect.anything()
    )
  })
})

// ─────────────────────────────────────────────
// Errores internos (500 / 503)
// ─────────────────────────────────────────────
describe('POST /api/checkout — errores internos', () => {
  it('retorna 500 si createOrder lanza un error de DB', async () => {
    mockCreateOrder.mockRejectedValueOnce(new Error('Database connection failed'))

    const res = await POST(makeRequest(validBody))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error).toMatch(/interno/i)
  })

  it('no expone detalles del error de DB al cliente', async () => {
    mockCreateOrder.mockRejectedValueOnce(new Error('Sensitive internal error with DB credentials'))

    const data = await (await POST(makeRequest(validBody))).json()
    expect(data.error).not.toContain('credentials')
  })

  it('retorna 503 si la factory de la pasarela activa lanza (defensivo)', async () => {
    mockGatewayFromInstance.mockImplementationOnce(() => { throw new Error('Wompi: faltan credenciales') })

    const res = await POST(makeRequest(validBody))
    expect(res.status).toBe(503)
  })
})
