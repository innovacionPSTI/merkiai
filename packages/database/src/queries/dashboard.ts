/**
 * HU-439 · Consultas del tablero del panel por rol (admin, vendedor, gestor de
 * contenido). Devuelven los datos crudos; la agregación por moneda y el formato
 * viven en la app.
 */
import type { Db } from '../client'

export async function getAdminDashboardData(db: Db, opts: { lowStockThreshold: number; startOfDay: Date; startOfWeek: Date; startOfMonth: Date }) {
  const { lowStockThreshold, startOfDay, startOfWeek, startOfMonth } = opts
  const [todayOrders, weekOrders, monthOrders, pendingCount, newCustomers, lowStock, recentOrders, topItems] = await Promise.all([
    db.from('orders').select('total, currency').gte('created_at', startOfDay.toISOString()),
    db.from('orders').select('total, currency').gte('created_at', startOfWeek.toISOString()),
    db.from('orders').select('total, currency').gte('created_at', startOfMonth.toISOString()),
    db.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('customers').select('*', { count: 'exact', head: true }).gte('created_at', startOfWeek.toISOString()),
    db.from('product_variants')
      .select('label, stock, product:products(name)')
      .lte('stock', lowStockThreshold)
      .order('stock', { ascending: true })
      .limit(5),
    db.from('orders')
      .select('order_number, customer_name, total, currency, status, created_at')
      .order('created_at', { ascending: false })
      .limit(6),
    db.from('order_items').select('product_id, product_name, qty'),
  ])
  return { todayOrders, weekOrders, monthOrders, pendingCount, newCustomers, lowStock, recentOrders, topItems }
}

export async function getSellerDashboardData(db: Db, opts: { lowStockThreshold: number; startOfDay: Date }) {
  const { lowStockThreshold, startOfDay } = opts
  const [pending, processing, shipped, deliveredToday, lowStock, urgentOrders] = await Promise.all([
    db.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'processing'),
    db.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'shipped'),
    db.from('orders').select('*', { count: 'exact', head: true })
      .eq('status', 'delivered')
      .gte('created_at', startOfDay.toISOString()),
    db.from('product_variants')
      .select('label, stock, product:products(name, slug)')
      .lte('stock', lowStockThreshold)
      .order('stock', { ascending: true })
      .limit(8),
    db.from('orders')
      .select('order_number, customer_name, customer_email, total, currency, status, created_at')
      .in('status', ['pending', 'processing'])
      .order('created_at', { ascending: true }) // los más antiguos primero = más urgentes
      .limit(8),
  ])
  return { pending, processing, shipped, deliveredToday, lowStock, urgentOrders }
}

export async function getContentDashboardData(db: Db, opts: { in7days: Date }) {
  const { in7days } = opts
  const [sections, blogPublished, blogDraft, heroItems, expiringCoupons] = await Promise.all([
    // page_sections for the home page (replaces section_settings)
    db.from('page_sections')
      .select('id, section_type, title, enabled')
      .eq('page_key', 'home')
      .order('order_index'),
    db.from('blog_posts').select('*', { count: 'exact', head: true }).eq('published', true),
    db.from('blog_posts').select('*', { count: 'exact', head: true }).eq('published', false),
    // Count enabled hero slides (replaces banners count)
    (async () => {
      try {
        const { data: heroSection } = await db.from('page_sections')
          .select('id')
          .eq('page_key', 'home')
          .eq('section_type', 'hero')
          .limit(1)
          .single()
        if (!heroSection) return { count: 0 }
        const res = await db
          .from('section_items')
          .select('*', { count: 'exact', head: true })
          .eq('section_id', heroSection.id)
          .eq('enabled', true)
        return { count: res.count ?? 0 }
      } catch {
        return { count: 0 }
      }
    })(),
    db.from('coupons')
      .select('code, expires_at, discount_type, discount_value, current_uses, max_uses')
      .eq('active', true)
      .not('expires_at', 'is', null)
      .lte('expires_at', in7days.toISOString())
      .order('expires_at', { ascending: true })
      .limit(5),
  ])
  return { sections, blogPublished, blogDraft, heroItems, expiringCoupons }
}
