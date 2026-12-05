'use client'

import { useState, useTransition, useEffect } from 'react'
import type { StoreConfig, TrustBadge } from '@merkiai/database'
import ImageUpload from '@/components/ImageUpload'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'

interface Props {
  initialConfig: StoreConfig | null
  /** HU-371 · si el Constructor está disponible, lo editorial (marca/redes/footer/
   *  navbar/nombre/descr.) se edita en "Ajustes de sitio" del Constructor y se
   *  retira de aquí para no duplicar. */
  editorialInConstructor?: boolean
}

export default function StoreConfigForm({ initialConfig, editorialInConstructor }: Props) {
  const tx = useTx()
  const [logoUrl, setLogoUrl]           = useState(initialConfig?.logo_url         ?? '')
  const [faviconUrl, setFaviconUrl]     = useState(initialConfig?.favicon_url       ?? '')
  const [whatsapp, setWhatsapp]         = useState(initialConfig?.whatsapp_number   ?? '')
  const [storeName, setStoreName]       = useState(initialConfig?.store_name        ?? '')
  const [orderPrefix, setOrderPrefix]   = useState(initialConfig?.order_prefix       ?? 'ORD')
  const [storeDescription, setStoreDescription] = useState(initialConfig?.store_description ?? '')
  const [seoKeywords, setSeoKeywords]   = useState(initialConfig?.seo_keywords      ?? '')
  const [storeEmail, setStoreEmail]     = useState(initialConfig?.store_email       ?? '')

  // Redes sociales
  const [igUrl, setIgUrl]         = useState(initialConfig?.instagram_url ?? '')
  const [igEnabled, setIgEnabled] = useState(initialConfig?.instagram_enabled ?? true)
  const [fbUrl, setFbUrl]         = useState(initialConfig?.facebook_url ?? '')
  const [fbEnabled, setFbEnabled] = useState(initialConfig?.facebook_enabled ?? true)
  const [ttUrl, setTtUrl]         = useState(initialConfig?.tiktok_url ?? '')
  const [ttEnabled, setTtEnabled] = useState(initialConfig?.tiktok_enabled ?? true)

  // Operaciones
  const [maintenanceMode, setMaintenanceMode] = useState(initialConfig?.maintenance_mode ?? false)
  const [analyticsEnabled, setAnalyticsEnabled] = useState(initialConfig?.analytics_enabled ?? false)

  // Navbar
  const [navShowCart, setNavShowCart] = useState(initialConfig?.nav_show_cart ?? true)
  const [navShowAuth, setNavShowAuth] = useState(initialConfig?.nav_show_auth ?? true)
  const [navShowWishlist, setNavShowWishlist] = useState(initialConfig?.nav_show_wishlist ?? true)

  // Footer
  const [footerShowStore, setFooterShowStore] = useState(initialConfig?.footer_show_store ?? true)
  const [footerShowBlog,  setFooterShowBlog]  = useState(initialConfig?.footer_show_blog  ?? true)
  const [footerShowLegal, setFooterShowLegal] = useState(initialConfig?.footer_show_legal ?? true)

  // Página de producto (ola PDP · HU-285/286/287)
  const [pdpShippingEstimator, setPdpShippingEstimator] = useState(initialConfig?.pdp_shipping_estimator ?? false)
  const [pdpRecommendations,  setPdpRecommendations]  = useState(initialConfig?.pdp_recommendations  ?? true)
  const [pdpShareEnabled,     setPdpShareEnabled]     = useState(initialConfig?.pdp_share_enabled     ?? true)

  // Inventario (HU-106): umbral de stock bajo.
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(initialConfig?.low_stock_threshold ?? 5)
  // HU-109 · recordatorio de carrito abandonado (solo si la migración e17/83 ya corrió).
  const cartReminderAvailable = Boolean(initialConfig && 'abandoned_cart_enabled' in initialConfig && initialConfig.abandoned_cart_enabled !== undefined)
  const [cartReminder, setCartReminder] = useState<boolean>(initialConfig?.abandoned_cart_enabled ?? false)
  // HU-110 · retiro en tienda (solo si la migración e17/84 ya corrió).
  const pickupAvailable = Boolean(initialConfig && 'pickup_enabled' in initialConfig && initialConfig.pickup_enabled !== undefined)
  const [pickupEnabled, setPickupEnabled] = useState<boolean>(initialConfig?.pickup_enabled ?? false)
  // HU-477 · interruptor de IA de la tienda (solo si la migración e17/100 ya corrió).
  const aiToggleAvailable = Boolean(initialConfig && 'ai_enabled' in initialConfig && initialConfig.ai_enabled !== undefined)
  const [aiEnabled, setAiEnabled] = useState<boolean>(initialConfig?.ai_enabled !== false)
  // HU-138a · asistente de compra (solo si la migración e17/102 ya corrió).
  const assistantToggleAvailable = Boolean(initialConfig && 'assistant_enabled' in initialConfig && initialConfig.assistant_enabled !== undefined)
  const [assistantOn, setAssistantOn] = useState<boolean>(initialConfig?.assistant_enabled === true)
  const [aiUsage, setAiUsage] = useState<{ total: number; ok: number; blocked: number; failed: number } | null>(null)
  useEffect(() => {
    if (!aiToggleAvailable) return
    fetch('/api/admin/ai/usage').then((r) => (r.ok ? r.json() : null)).then((d) => d && setAiUsage(d)).catch(() => undefined)
  }, [aiToggleAvailable])
  // HU-179 · ruteo de despacho (solo si la migración e17/86 corrió).
  const routingAvailable = Boolean(initialConfig && 'fulfillment_routing_mode' in initialConfig && initialConfig.fulfillment_routing_mode !== undefined)
  const [routingAuto, setRoutingAuto] = useState<boolean>(initialConfig?.fulfillment_routing_mode === 'auto')
  const [cartDelayHours, setCartDelayHours] = useState<number>(initialConfig?.abandoned_cart_delay_hours ?? 4)

  // Badges de confianza
  const [badges, setBadges] = useState<TrustBadge[]>(initialConfig?.trust_badges ?? [])
  const [newBadgeText, setNewBadgeText] = useState('')

  function addBadge() {
    const text = newBadgeText.trim()
    if (!text) return
    setBadges((prev) => [...prev, { text, enabled: true }])
    setNewBadgeText('')
  }

  function removeBadge(i: number) {
    setBadges((prev) => prev.filter((_, idx) => idx !== i))
  }

  function toggleBadge(i: number) {
    setBadges((prev) => prev.map((b, idx) => idx === i ? { ...b, enabled: !b.enabled } : b))
  }

  function updateBadgeText(i: number, text: string) {
    setBadges((prev) => prev.map((b, idx) => idx === i ? { ...b, text } : b))
  }

  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [, startTransition] = useTransition()

  async function handleSave() {
    setStatus('saving')
    setErrorMsg('')

    try {
      const res = await fetch('/api/admin/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Operacional (siempre vive en Configuración → General)
          whatsapp_number:    whatsapp          || null,
          order_prefix:       (orderPrefix || 'ORD').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 10) || 'ORD',
          seo_keywords:       seoKeywords       || null,
          store_email:        storeEmail        || null,
          maintenance_mode:   maintenanceMode,
          analytics_enabled:  analyticsEnabled,
          pdp_shipping_estimator: pdpShippingEstimator,
          pdp_recommendations:    pdpRecommendations,
          pdp_share_enabled:      pdpShareEnabled,
          low_stock_threshold:    lowStockThreshold,
          ...(cartReminderAvailable ? { abandoned_cart_enabled: cartReminder, abandoned_cart_delay_hours: cartDelayHours } : {}),
          ...(pickupAvailable ? { pickup_enabled: pickupEnabled } : {}),
          ...(aiToggleAvailable ? { ai_enabled: aiEnabled } : {}),
          ...(assistantToggleAvailable ? { assistant_enabled: assistantOn } : {}),
          ...(routingAvailable ? { fulfillment_routing_mode: routingAuto ? 'auto' : 'default' } : {}),
          trust_badges:       badges,
          // HU-371 · editorial: solo se envía si NO está en el Constructor (evita sobrescribir)
          ...(editorialInConstructor ? {} : {
            logo_url:           logoUrl           || null,
            favicon_url:        faviconUrl        || null,
            store_name:         storeName         || 'Mi Tienda',
            store_description:  storeDescription  || null,
            instagram_url:      igUrl      || null,
            instagram_enabled:  igEnabled,
            facebook_url:       fbUrl      || null,
            facebook_enabled:   fbEnabled,
            tiktok_url:         ttUrl      || null,
            tiktok_enabled:     ttEnabled,
            nav_show_cart:      navShowCart,
            nav_show_auth:      navShowAuth,
            nav_show_wishlist:  navShowWishlist,
            footer_show_store:  footerShowStore,
            footer_show_blog:   footerShowBlog,
            footer_show_legal:  footerShowLegal,
          }),
        }),
      })
      const data = await res.json()

      if (!res.ok) {
        setErrorMsg(data.error ?? 'Error desconocido')
        setStatus('error')
        return
      }

      setStatus('saved')
      startTransition(() => { setTimeout(() => setStatus('idle'), 3000) })
    } catch {
      setErrorMsg(tx("Error de red al guardar"))
      setStatus('error')
    }
  }

  return (
    <div className="space-y-6">

      {/* HU-371 · puntero: lo editorial vive en el Constructor para no duplicar */}
      {editorialInConstructor && (
        <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 px-5 py-4">
          <p className="font-brand text-sm text-brand-primary">
            <T>La</T> <strong><T>marca, redes, navegación y pie de página</T></strong> <T>ahora se editan en el</T>{' '}
            <a href="/constructor" className="underline font-semibold hover:text-indigo-700"><T>Constructor → Ajustes de sitio</T></a><T>. Aquí quedan solo los ajustes operativos.</T>
          </p>
        </div>
      )}

      {/* Marca: logo + favicon — HU-371: se oculta si se edita en el Constructor */}
      {!editorialInConstructor && (
      <div className="bg-white rounded-2xl p-6 shadow-sm">
        <h2 className="font-display text-brand-primary text-lg mb-4"><T>Marca</T></h2>
        <p className="font-brand text-xs font-semibold text-brand-primary mb-1"><T>Logo de la tienda</T></p>
        <p className="font-brand text-xs text-brand-primary/40 mb-3">
          <T>Aparece en la barra de navegación y el pie de página. PNG o WebP con fondo transparente recomendado. Dimensiones sugeridas:</T> <strong><T>400 × 400 px</T></strong>.
        </p>
        <div className="w-48">
          <ImageUpload
            value={logoUrl}
            onChange={setLogoUrl}
            bucket="logos"
            label=""
            sizeClass="w-48 h-48"
          />
        </div>

        {/* Favicon (dentro de la tarjeta Marca) */}
        <div className="border-t border-gray-100 pt-5 mt-5">
        <p className="font-brand text-xs font-semibold text-brand-primary mb-1"><T>Favicon</T></p>
        <p className="font-brand text-xs text-brand-primary/40 mb-3">
          <T>Icono que aparece en la pestaña del navegador y en marcadores. PNG cuadrado recomendado. Dimensiones:</T> <strong><T>64 × 64 px</T></strong><T>. Si no se sube, se usa el</T> <code>favicon.ico</code> <T>estático.</T>
        </p>
        <div className="w-24">
          <ImageUpload
            value={faviconUrl}
            onChange={setFaviconUrl}
            bucket="logos"
            label=""
            sizeClass="w-24 h-24"
          />
        </div>
        {faviconUrl && (
          <p className="font-brand text-xs text-brand-primary/40 mt-2">
            <T>Vista previa del favicon:</T>{' '}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={faviconUrl} alt="favicon" className="inline-block w-6 h-6 align-middle rounded" />
          </p>
        )}
        </div>
      </div>
      )}

      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <h2 className="font-display text-brand-primary text-lg"><T>Información de la tienda</T></h2>
        {/* WhatsApp */}
        <div>
          <label className="font-brand text-xs font-semibold text-brand-primary block mb-1">
            <T>Número de WhatsApp</T>
          </label>
          <p className="font-brand text-xs text-brand-primary/40 mb-2">
            <T>Formato internacional sin + ni espacios (ej. 573001234567).</T>
          </p>
          <input
            type="tel"
            value={whatsapp}
            onChange={(e) => setWhatsapp(e.target.value)}
            placeholder="573001234567"
            className="w-64 border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary"
          />
        </div>

        {/* Nombre — HU-371: editorial, se edita en el Constructor cuando está disponible */}
        {!editorialInConstructor && (
        <div>
          <label className="font-brand text-xs font-semibold text-brand-primary block mb-1">
            <T>Nombre de la tienda</T>
          </label>
          <input
            type="text"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            placeholder={tx("Nombre de la tienda")}
            className="w-64 border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary"
          />
        </div>
        )}

        {/* Prefijo del número de orden */}
        <div>
          <label className="font-brand text-xs font-semibold text-brand-primary block mb-1">
            <T>Prefijo del número de orden</T>
          </label>
          <p className="font-brand text-xs text-brand-primary/40 mb-2">
            <T>Se antepone al consecutivo (ej.</T> <strong>{(orderPrefix || 'ORD').toUpperCase()}-0001</strong><T>). Letras, números, guion y guion bajo.</T>
          </p>
          <input
            type="text"
            value={orderPrefix}
            onChange={(e) => setOrderPrefix(e.target.value)}
            placeholder="ORD"
            maxLength={10}
            className="w-40 border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm uppercase focus:outline-none focus:border-brand-primary"
          />
        </div>

        {/* Descripción SEO — HU-371: editorial, se edita en el Constructor cuando está disponible */}
        {!editorialInConstructor && (
        <div>
          <label className="font-brand text-xs font-semibold text-brand-primary block mb-1">
            <T>Descripción SEO</T>
          </label>
          <p className="font-brand text-xs text-brand-primary/40 mb-2">
            Se usa en &lt;meta description&gt; y Open Graph. Máx. 160 caracteres recomendado.
          </p>
          <textarea
            value={storeDescription}
            onChange={(e) => setStoreDescription(e.target.value)}
            placeholder={tx("Bienvenido a nuestra tienda. Explora productos de calidad y realiza tu pedido de forma segura.")}
            rows={3}
            maxLength={300}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary resize-none"
          />
          <p className="text-xs text-brand-primary/30 mt-1 text-right">
            {storeDescription.length}/300
          </p>
        </div>
        )}

        {/* Keywords SEO */}
        <div>
          <label className="font-brand text-xs font-semibold text-brand-primary block mb-1">
            <T>Palabras clave SEO</T>
          </label>
          <p className="font-brand text-xs text-brand-primary/40 mb-2">
            <T>Separadas por comas. Ej: tienda online, envíos a todo el país, compra segura.</T>
          </p>
          <input
            type="text"
            value={seoKeywords}
            onChange={(e) => setSeoKeywords(e.target.value)}
            placeholder={tx("tienda online, ecommerce, envíos")}
            className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary"
          />
        </div>

        {/* Email */}
        <div>
          <label className="font-brand text-xs font-semibold text-brand-primary block mb-1">
            <T>Email de contacto</T>
          </label>
          <input
            type="email"
            value={storeEmail}
            onChange={(e) => setStoreEmail(e.target.value)}
            placeholder="contacto@mitienda.com"
            className="w-64 border border-gray-200 rounded-xl px-4 py-2.5 font-brand text-sm focus:outline-none focus:border-brand-primary"
          />
        </div>
      </div>

      {/* Redes sociales — HU-371: editorial, se edita en el Constructor cuando está disponible */}
      {!editorialInConstructor && (
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Redes sociales</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Los iconos aparecen en el footer solo si están habilitados y tienen URL.</T>
          </p>
        </div>

        {[
          {
            key: 'instagram',
            label: 'Instagram',
            placeholder: 'https://instagram.com/mitienda',
            url: igUrl, setUrl: setIgUrl,
            enabled: igEnabled, setEnabled: setIgEnabled,
          },
          {
            key: 'facebook',
            label: 'Facebook',
            placeholder: 'https://facebook.com/mitienda',
            url: fbUrl, setUrl: setFbUrl,
            enabled: fbEnabled, setEnabled: setFbEnabled,
          },
          {
            key: 'tiktok',
            label: 'TikTok',
            placeholder: 'https://tiktok.com/@mitienda',
            url: ttUrl, setUrl: setTtUrl,
            enabled: ttEnabled, setEnabled: setTtEnabled,
          },
        ].map((sn) => (
          <div key={sn.key} className="flex items-center gap-3">
            {/* Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={sn.enabled}
              onClick={() => sn.setEnabled((v: boolean) => !v)}
              className={`relative flex-shrink-0 inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                sn.enabled ? 'bg-brand-primary' : 'bg-brand-primary/20'
              }`}
            >
              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                sn.enabled ? 'translate-x-4' : 'translate-x-0.5'
              }`} />
            </button>

            {/* Label */}
            <span className={`font-brand text-xs font-semibold w-20 ${sn.enabled ? 'text-brand-primary' : 'text-brand-primary/30'}`}>
              {sn.label}
            </span>

            {/* URL input */}
            <input
              type="url"
              value={sn.url}
              onChange={(e) => sn.setUrl(e.target.value)}
              placeholder={sn.placeholder}
              disabled={!sn.enabled}
              className="flex-1 border border-gray-200 rounded-xl px-4 py-2 font-brand text-sm focus:outline-none focus:border-brand-primary disabled:opacity-30 disabled:cursor-not-allowed"
            />
          </div>
        ))}
      </div>
      )}

      {/* Operaciones del sitio */}
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Operaciones</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Ajustes que afectan la disponibilidad y el comportamiento global del sitio.</T>
          </p>
        </div>

        {/* Modo mantenimiento */}
        <div className="flex items-start gap-4 p-4 rounded-xl border border-gray-100">
          <button
            type="button"
            role="switch"
            aria-checked={maintenanceMode}
            onClick={() => setMaintenanceMode((v) => !v)}
            className={`mt-0.5 relative flex-shrink-0 inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              maintenanceMode ? 'bg-red-500' : 'bg-brand-primary/20'
            }`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              maintenanceMode ? 'translate-x-4' : 'translate-x-0.5'
            }`} />
          </button>
          <div>
            <p className={`font-brand text-sm font-semibold ${maintenanceMode ? 'text-red-600' : 'text-brand-primary'}`}>
              <T>Modo mantenimiento</T>
              {maintenanceMode && (
                <span className="ml-2 text-xs font-normal bg-red-100 text-red-600 px-2 py-0.5 rounded-full"><T>Activo</T></span>
              )}
            </p>
            <p className="font-brand text-xs text-brand-primary/40 mt-0.5">
              Muestra una página de &quot;sitio en mantenimiento&quot; a los visitantes. Las APIs y el panel admin siguen funcionando.
            </p>
          </div>
        </div>

        {/* Analytics */}
        <div className="flex items-start gap-4 p-4 rounded-xl border border-gray-100">
          <button
            type="button"
            role="switch"
            aria-checked={analyticsEnabled}
            onClick={() => setAnalyticsEnabled((v) => !v)}
            className={`mt-0.5 relative flex-shrink-0 inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              analyticsEnabled ? 'bg-brand-primary' : 'bg-brand-primary/20'
            }`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              analyticsEnabled ? 'translate-x-4' : 'translate-x-0.5'
            }`} />
          </button>
          <div>
            <p className="font-brand text-sm font-semibold text-brand-primary">Vercel Analytics</p>
            <p className="font-brand text-xs text-brand-primary/40 mt-0.5">
              <T>Activa el seguimiento de visitas con Vercel Analytics. No requiere cookies ni afecta la privacidad del usuario.</T>
            </p>
          </div>
        </div>
      </div>

      {/* Navbar — HU-371: editorial, se edita en el Constructor cuando está disponible */}
      {!editorialInConstructor && (
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Barra de navegación</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Los ítems del menú se configuran desde</T>{' '}
            <a href="/nav" className="underline hover:text-brand-primary"><T>Navegación</T></a><T>. Aquí puedes mostrar u ocultar el carrito y el botón de acceso.</T>
          </p>
        </div>
        {[
          { label: 'Mostrar carrito', val: navShowCart, set: setNavShowCart },
          { label: 'Mostrar acceso / cuenta', val: navShowAuth, set: setNavShowAuth },
          { label: 'Mostrar lista de deseos', val: navShowWishlist, set: setNavShowWishlist },
        ].map((col) => (
          <div key={col.label} className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={col.val}
              onClick={() => col.set((v: boolean) => !v)}
              className={`relative flex-shrink-0 inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                col.val ? 'bg-brand-primary' : 'bg-brand-primary/20'
              }`}
            >
              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                col.val ? 'translate-x-4' : 'translate-x-0.5'
              }`} />
            </button>
            <span className={`font-brand text-sm font-semibold ${col.val ? 'text-brand-primary' : 'text-brand-primary/30'}`}>
              {col.label}
            </span>
          </div>
        ))}
      </div>
      )}

      {/* Columnas del footer — HU-371: editorial, se edita en el Constructor cuando está disponible */}
      {!editorialInConstructor && (
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Pie de página</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Las columnas de Servicios y Nosotros se controlan desde</T> <strong><T>Páginas</T></strong><T>. Aquí puedes mostrar u ocultar las columnas estáticas.</T>
          </p>
        </div>
        {[
          { label: 'Tienda', val: footerShowStore, set: setFooterShowStore },
          { label: 'Blog',   val: footerShowBlog,  set: setFooterShowBlog },
          { label: 'Legal',  val: footerShowLegal, set: setFooterShowLegal },
        ].map((col) => (
          <div key={col.label} className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={col.val}
              onClick={() => col.set((v: boolean) => !v)}
              className={`relative flex-shrink-0 inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                col.val ? 'bg-brand-primary' : 'bg-brand-primary/20'
              }`}
            >
              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                col.val ? 'translate-x-4' : 'translate-x-0.5'
              }`} />
            </button>
            <span className={`font-brand text-sm font-semibold ${col.val ? 'text-brand-primary' : 'text-brand-primary/30'}`}>
              {col.label}
            </span>
          </div>
        ))}
      </div>
      )}

      {/* Página de producto (ola PDP · HU-285/286/287) */}
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Página de producto</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Funciones opcionales de la ficha de producto. El diseño se adapta a tu plantilla.</T>
          </p>
        </div>
        {[
          { label: 'Estimador de envío', hint: 'El comprador calcula costo y tiempo a su ciudad desde la ficha.', val: pdpShippingEstimator, set: setPdpShippingEstimator },
          { label: 'Vistos recientemente', hint: 'Muestra un carrusel con los últimos productos que vio el comprador.', val: pdpRecommendations, set: setPdpRecommendations },
          { label: 'Botón de compartir', hint: 'Compartir por WhatsApp o copiar el enlace del producto.', val: pdpShareEnabled, set: setPdpShareEnabled },
        ].map((row) => (
          <div key={row.label} className="flex items-start gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={row.val}
              onClick={() => row.set((v: boolean) => !v)}
              className={`relative flex-shrink-0 mt-0.5 inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                row.val ? 'bg-brand-primary' : 'bg-brand-primary/20'
              }`}
            >
              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                row.val ? 'translate-x-4' : 'translate-x-0.5'
              }`} />
            </button>
            <div>
              <span className={`font-brand text-sm font-semibold ${row.val ? 'text-brand-primary' : 'text-brand-primary/30'}`}>
                {row.label}
              </span>
              <p className="font-brand text-xs text-brand-primary/40">{row.hint}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Inventario (HU-106) */}
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Inventario</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Alertas de stock bajo. Los productos con reposición automática (backorder) no se avisan.</T>
          </p>
        </div>
        <div className="flex items-start gap-3">
          <input
            type="number"
            min={0}
            step={1}
            value={lowStockThreshold}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10)
              setLowStockThreshold(Number.isFinite(n) ? Math.max(0, n) : 0)
            }}
            className="w-24 rounded-lg border border-brand-primary/15 px-3 py-2 font-brand text-sm text-brand-primary focus:border-brand-primary focus:outline-none"
          />
          <div>
            <span className="font-brand text-sm font-semibold text-brand-primary"><T>Umbral de stock bajo</T></span>
            <p className="font-brand text-xs text-brand-primary/40">
              <T>Una variante se marca en bajo stock cuando su existencia es igual o menor a este número.</T>
            </p>
          </div>
        </div>
      </div>

      {/* Retiro en tienda (HU-110) */}
      {pickupAvailable && (
        <div className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
          <div>
            <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Retiro en tienda</T></h2>
            <p className="font-brand text-xs text-brand-primary/40">
              <T>Permite que el cliente recoja su pedido sin costo de envío en las ubicaciones marcadas como punto de retiro (Inventario → Ubicaciones). Solo se ofrecen las sedes con disponibilidad de todo el carrito.</T>
            </p>
          </div>
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={pickupEnabled} onChange={(e) => setPickupEnabled(e.target.checked)} className="h-4 w-4" />
            <span className="font-brand text-sm font-semibold text-brand-primary"><T>Ofrecer retiro en tienda en el pago</T></span>
          </label>
        </div>
      )}

      {/* Inteligencia artificial (HU-477 AC-4) */}
      {aiToggleAvailable && (
        <div className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
          <div>
            <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Inteligencia artificial</T></h2>
            <p className="font-brand text-xs text-brand-primary/40">
              <T>Activa las funciones con IA de la tienda: sugerencias de textos de producto en el panel y búsqueda inteligente en el sitio. Si la desactivas, no se envía ningún dato a proveedores de IA y la búsqueda funciona solo por texto.</T>
            </p>
          </div>
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} className="h-4 w-4" />
            <span className="font-brand text-sm font-semibold text-brand-primary"><T>Usar inteligencia artificial en esta tienda</T></span>
          </label>
          {assistantToggleAvailable && (
            <label className="flex items-start gap-3 pl-7">
              <input type="checkbox" checked={assistantOn && aiEnabled} disabled={!aiEnabled} onChange={(e) => setAssistantOn(e.target.checked)} className="h-4 w-4 mt-0.5" />
              <span className="font-brand text-sm text-brand-primary">
                <span className="font-semibold"><T>Asistente de compras en el sitio</T></span>
                <span className="block text-xs text-brand-primary/50"><T>Un chat que recomienda y compara productos de tu catálogo. Solo consulta: no crea pedidos ni cambia nada. Se identifica como asistente con IA y ofrece hablar con una persona por WhatsApp si lo configuraste.</T></span>
              </span>
            </label>
          )}
          {aiUsage && aiUsage.total > 0 && (
            <p className="font-brand text-xs text-brand-primary/50">
              {tx('Últimos 30 días: {total} usos de IA · {ok} correctos · {blocked} bloqueados por seguridad · {failed} con error.', aiUsage)}
            </p>
          )}
        </div>
      )}

      {/* Ruteo de despacho (HU-179) */}
      {routingAvailable && (
        <div className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
          <div>
            <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Sede que despacha</T></h2>
            <p className="font-brand text-xs text-brand-primary/40">
              <T>Por defecto todos los pedidos salen de la sede predeterminada. Con el ruteo automático cada pedido sale de la sede que tenga todo el pedido disponible, prefiriendo la de la misma ciudad o departamento del cliente. Si ninguna lo cubre, el pedido queda marcado para que elijas la sede.</T>
            </p>
          </div>
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={routingAuto} onChange={(e) => setRoutingAuto(e.target.checked)} className="h-4 w-4" />
            <span className="font-brand text-sm font-semibold text-brand-primary"><T>Elegir la sede automáticamente por disponibilidad y cercanía</T></span>
          </label>
        </div>
      )}

      {/* Carrito abandonado (HU-109) */}
      {cartReminderAvailable && (
        <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
          <div>
            <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Carrito abandonado</T></h2>
            <p className="font-brand text-xs text-brand-primary/40">
              <T>Envía un correo a quien dejó productos en el carrito después de escribir su correo en el pago. Se envía una sola vez y el cliente puede darse de baja. El texto se edita en Correos → Plantillas.</T>
            </p>
          </div>
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={cartReminder} onChange={(e) => setCartReminder(e.target.checked)} className="h-4 w-4" />
            <span className="font-brand text-sm font-semibold text-brand-primary"><T>Enviar recordatorio de carrito abandonado</T></span>
          </label>
          <div className="flex items-start gap-3">
            <input
              type="number" min={1} max={72} step={1} value={cartDelayHours} disabled={!cartReminder}
              onChange={(e) => { const n = parseInt(e.target.value, 10); setCartDelayHours(Number.isFinite(n) ? Math.min(72, Math.max(1, n)) : 4) }}
              className="w-24 rounded-lg border border-brand-primary/15 px-3 py-2 font-brand text-sm text-brand-primary focus:border-brand-primary focus:outline-none disabled:opacity-40"
            />
            <div>
              <span className="font-brand text-sm font-semibold text-brand-primary"><T>Horas de espera</T></span>
              <p className="font-brand text-xs text-brand-primary/40"><T>Tiempo sin actividad antes de enviar el recordatorio (1 a 72 horas).</T></p>
            </div>
          </div>
        </div>
      )}

      {/* Badges de confianza */}
      <div className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
        <div>
          <h2 className="font-display text-brand-primary text-lg mb-0.5"><T>Badges de confianza</T></h2>
          <p className="font-brand text-xs text-brand-primary/40">
            <T>Se muestran en la página de cada producto. Incluye emoji si quieres (ej: 🚚 Envío gratis · ✓ Garantía).</T>
          </p>
        </div>

        {/* Lista */}
        <div className="space-y-2">
          {badges.map((badge, i) => (
            <div key={i} className="flex items-center gap-2">
              {/* Toggle activo */}
              <button
                type="button"
                role="switch"
                aria-checked={badge.enabled}
                onClick={() => toggleBadge(i)}
                className={`flex-shrink-0 relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  badge.enabled ? 'bg-brand-primary' : 'bg-brand-primary/20'
                }`}
              >
                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  badge.enabled ? 'translate-x-4' : 'translate-x-0.5'
                }`} />
              </button>

              {/* Texto editable */}
              <input
                type="text"
                value={badge.text}
                onChange={(e) => updateBadgeText(i, e.target.value)}
                className="flex-1 border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm focus:outline-none focus:border-brand-primary"
              />

              {/* Eliminar */}
              <button
                type="button"
                onClick={() => removeBadge(i)}
                aria-label={tx("Eliminar badge")}
                className="text-brand-primary/30 hover:text-red-500 transition-colors text-lg leading-none px-1"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        {/* Agregar nuevo */}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newBadgeText}
            onChange={(e) => setNewBadgeText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addBadge())}
            placeholder={tx("ej: ✓ Calidad garantizada")}
            className="flex-1 border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm focus:outline-none focus:border-brand-primary"
          />
          <button
            type="button"
            onClick={addBadge}
            disabled={!newBadgeText.trim()}
            className="font-brand text-sm bg-brand-primary text-brand-cream px-4 py-2 rounded-xl hover:bg-brand-dark transition-colors disabled:opacity-40"
          >
            <T>+ Agregar</T>
          </button>
        </div>
      </div>

      {/* Actions — barra fija al pie para que "Guardar" esté siempre a la vista */}
      <div className="sticky bottom-4 mt-2 px-6 py-4 bg-white/95 backdrop-blur border border-gray-100 rounded-2xl shadow-sm flex items-center gap-4">
        <button
          onClick={handleSave}
          disabled={status === 'saving'}
          className="bg-brand-primary text-brand-cream rounded-xl px-6 py-2.5 font-brand text-sm hover:bg-brand-dark transition-colors disabled:opacity-50"
        >
          {status === 'saving' ? 'Guardando...' : tx("Guardar cambios")}
        </button>

        {status === 'saved' && (
          <span className="font-brand text-sm text-green-600 flex items-center gap-1">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            <T>Guardado</T>
          </span>
        )}
        {status === 'error' && (
          <span className="font-brand text-sm text-red-600">{errorMsg}</span>
        )}
      </div>
    </div>
  )
}
