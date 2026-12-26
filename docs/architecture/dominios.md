# Dominios de Merkiai (HU-195 / HU-197)

> Generado por `node scripts/check-domain-boundaries.mjs --doc` a partir de `scripts/lib/domain-map.mjs`. No editar a mano.

Cada tabla tiene **un dueño**: solo los módulos de ese dominio la escriben. Otro dominio la lee por la **API pública** del dueño o reacciona a sus **eventos** (`domain_events`, HU-196). El guard `check-domain-boundaries` lo verifica en CI y solo deja pasar la deuda ya registrada en `scripts/domain-boundaries-baseline.json`.

| Dominio | Qué cubre | Tablas | API pública |
|---|---|---|---|
| **catalog** | Productos, variantes, categorías, precios por lista, paquetes y reseñas | `products`, `product_variants`, `variant_types`, `categories`, `product_reviews`, `bundles`, `bundle_components`, `price_lists`, `price_list_items`, `modifier_groups`, `modifier_options`, `product_translations`, `category_translations` | `queries/products`, `queries/variant-prices`, `queries/bundles`, `queries/price-lists`, `queries/market-pricing`, `queries/recommendations` |
| **inventory** | Existencias, sedes, unidades de medida, movimientos (ledger), compras, producción, lotes y seriales | `stock_items`, `stock_movements`, `stock_transfers`, `stock_lots`, `stock_serials`, `locations`, `suppliers`, `purchases`, `purchase_items`, `uoms`, `boms`, `bom_components`, `production_orders`, `stock_notifications`, `order_item_traces` | `lib/stock`, `queries/sale-ledger`, `queries/locations`, `queries/stock-items`, `queries/stock-movements`, `queries/stock-traces`, `queries/uom`, `queries/production`, `queries/stock-transfer` |
| **sales** | Carrito, pedidos, cotizaciones, devoluciones, reembolsos, riesgo, ruteo de despacho y retiro en tienda | `orders`, `cart_items`, `abandoned_carts`, `quotes`, `quote_items`, `order_returns`, `order_refunds`, `order_risk`, `wishlist_items` | `queries/orders`, `lib/checkout-pricing`, `queries/refunds`, `queries/returns`, `queries/fulfillment-routing`, `queries/pickup`, `queries/purchase-patterns` |
| **customers** | Clientes, direcciones, segmentos y perfiles | `customers`, `customer_addresses`, `shipping_profiles`, `customer_segments`, `customer_segment_members`, `profiles` | `queries/customers`, `queries/customer-addresses`, `queries/segments`, `queries/segment-suggest` |
| **promotions** | Cupones, promociones, campañas VIP, tarjetas de regalo, saldo a favor y fidelización | `coupons`, `promotions`, `gift_cards`, `store_credit_ledger`, `store_value_redemptions`, `loyalty_programs`, `loyalty_ledger`, `vip_campaigns`, `vip_campaign_scope`, `vip_campaign_templates`, `vip_campaign_notifications` | `queries/coupons`, `queries/promotions`, `queries/gift-cards`, `queries/loyalty`, `queries/vip-campaigns` |
| **payments** | Configuración de pasarelas, instancias de integración, conciliación e idempotencia de webhooks | `payment_config`, `integration_instances`, `processed_webhook_events` | `queries/payment-config`, `queries/integration-instances`, `providers/payment/*`, `lib/webhook-idempotency`, `lib/bold-reconcile`, `lib/wompi-reconcile`, `lib/tucompra-reconcile` |
| **shipping** | Configuración de envíos y estados de guía | `shipping_config` | `queries/shipping-config`, `lib/shipping-config`, `providers/shipping/*` |
| **fiscal** | Impuestos y facturación electrónica | `tax_classes`, `tax_rules`, `fiscal_documents`, `fiscal_numbering_ranges`, `fiscal_settings` | `queries/taxes`, `queries/einvoicing`, `providers/invoicing/*` |
| **receivables** | Cartera: cuentas por cobrar, cuotas, abonos, consignación | `receivable_documents`, `receivable_installments`, `receivable_invoice_events`, `receivable_lines`, `receivable_movements`, `receivables_settings` | `queries/receivables`, `queries/receivables-engine`, `queries/receivables-link` |
| **pos** | Punto de venta: cajas, cajeros, turnos, pagos, metas, mesas y comandas | `pos_devices`, `pos_goals`, `pos_location_goals`, `pos_panel_supervisors`, `pos_kitchen_tickets`, `pos_operators`, `pos_pairing_codes`, `pos_settings`, `pos_sync_events`, `pos_tables`, `pos_tenders`, `cash_sessions`, `cash_movements` | `queries/pos`, `pos/*` |
| **content** | Sitio: páginas, secciones, colecciones, blog, menú, temas, traducciones, medios, sub-portales e intranet | `pages`, `page_sections`, `section_items`, `collections`, `collection_items`, `blog_posts`, `nav_items`, `themes`, `saved_blocks`, `content_revisions`, `redirects`, `page_translations`, `blog_post_translations`, `media_assets`, `subportals`, `subportal_editors`, `portal_groups`, `portal_group_members`, `private_files`, `page_view_daily`, `storage_objects` | `queries/pages`, `queries/content`, `queries/collections`, `queries/blog`, `queries/translations`, `queries/home`, `queries/nav`, `queries/themes`, `blocks/*`, `providers/storage/*`, `providers/cdn/*`, `queries/media`, `queries/portal`, `queries/page-package` |
| **services** | Formularios, trámites, certificados y membresías | `form_submissions`, `requests`, `request_types`, `request_events`, `request_attachments`, `certificates`, `memberships`, `membership_plans`, `membership_charges`, `membership_events` | `queries/forms`, `queries/requests`, `queries/certificates`, `queries/memberships` |
| **messaging** | Correo transaccional, plantillas, bitácora de envíos y boletín | `email_log`, `email_templates`, `newsletter_subscribers`, `email_suppressions`, `customer_consents` | `queries/email-log`, `queries/email-templates`, `lib/email`, `lib/email-config`, `lib/storefront-email`, `providers/email/*`, `queries/newsletter`, `queries/email-suppressions`, `lib/email-suppression`, `lib/email-webhook`, `providers/messaging/*`, `queries/messaging`, `queries/customer-consents`, `lib/consents` |
| **intelligence** | IA, embeddings, eventos de comportamiento y métricas de experiencia | `ai_events`, `ai_usage`, `behavior_events`, `product_embeddings`, `web_vitals` | `queries/ai-events`, `queries/ai-usage`, `queries/behavior`, `queries/product-embeddings`, `providers/ai/*`, `queries/web-vitals` |
| **platform** | Configuración de la tienda, mercados, auditoría, límites, eventos de dominio e integraciones salientes | `store_config`, `admin_config`, `markets`, `audit_log`, `rate_limit_counters`, `domain_events`, `domain_event_deliveries`, `webhook_endpoints`, `webhook_deliveries`, `api_keys`, `site_backups` | `queries/store-config`, `queries/admin-config`, `queries/markets`, `queries/audit`, `queries/rate-limit`, `queries/integrations`, `lib/domain-events`, `platform/*` |

## Kernel compartido

`client`, `types`, `index`, `testing`, `attribution`, `lib/redact`, `lib/tracing`, `lib/error-reporter`, `lib/secret-box`, `lib/csv`, `lib/slug`, `lib/contract`, `lib/event-contracts`, `queries/index`, `providers/registry`

## Orquestadores (cruzan dominios a propósito)

| Módulo | Motivo |
|---|---|
| `queries/seed` | siembra una tienda nueva en todos los dominios |
| `queries/teardown` | borra una tienda completa (todos los dominios) |
| `queries/apply-preset` | aplica un preset: catálogo, contenido, tema y configuración |
| `queries/store-to-preset` | lee la tienda completa para guardarla como preset |
| `queries/site-package` | exporta/importa el sitio (contenido, catálogo, configuración) |
| `queries/site-backups` | respaldos programados: lee el sitio y los datos de varios dominios (HU-133) |
| `queries/admin-site-snapshot` | foto del sitio para el panel (lectura transversal) |
| `queries/customer-privacy` | exportar/borrar los datos de un cliente en todos los dominios (HU-151) |
| `queries/retention` | retención de datos operativos en varios dominios (HU-185) |
| `queries/dashboard` | tablero del panel (lectura transversal) |
| `queries/reports` | reportes (lectura transversal) |
| `queries/admin-lookups` | listas de selección del panel (lectura transversal) |
| `queries/setup-progress` | avance de «Configura tu tienda»: pagos, envíos, impuestos, correo, sitio (lectura transversal, HU-531) |
| `queries/group-kpis` | indicadores del inicio de cada grupo del menú (lectura transversal, HU-528) |
| `queries/admin-search` | buscador de comandos del panel: pedidos, clientes y productos (lectura transversal, HU-530) |

## Deuda registrada

- Escrituras cruzadas aceptadas: **0**
- Importaciones de internals de otro dominio: **0**

Para bajar la deuda: mover la escritura a una función del dominio dueño (y llamarla), o publicar un evento y que el dueño reaccione. Luego `node scripts/check-domain-boundaries.mjs --update`.
