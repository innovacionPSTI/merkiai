# Integración en `develop` (v315–v346) → `test`

> `develop` ya integra (merge local, sin push) `feature/legal-formularios`, `feature/pre-golive-constructor`, `feature/integraciones-api` y `feature/traduccion-fidelizacion`: legal y formularios, pre go-live (E20/E22/E23/E26), correo por tienda (ADR-013), la capa de IA (ADR-014), webhooks + API pública (HU-165) y traducción con IA (HU-118). Sin conflictos: las ramas eran lineales sobre `develop`.

## 1. Alcance

| Bloque | Versiones | Historias |
|---|---|---|
| Legal y formularios | v315–v319 | HU-151, HU-152, HU-186, HU-320/321/324, HU-322/323 |
| Marketing, membresías, portal | v320–v323 | HU-330…332, HU-310…315, HU-340…343, HU-376/377 |
| Pre go-live | v324–v325 | HU-446 (JWT ES256), HU-445 (carga + índices), HU-378, ADR-012 (borrador), HU-364 |
| Correo por tienda | v326 | HU-175 v2 / ADR-013 (Resend o SMTP propio, verificación de dominio, respaldo trial) |
| IA: gobierno y seguridad | v327–v329 | HU-470 (ADR-014, amenazas, planillas), HU-135/222, HU-471/474/475, HU-476 (Garak) |
| IA: funciones | v330–v344 | IA-01, HU-137/119/473, HU-477, HU-136, HU-138a/b + HU-472, HU-223, HU-224a/b/c (+HU-143), HU-142, HU-140, HU-141, HU-145 |
| Integraciones | v345 | HU-165 (webhooks firmados + API pública v1; `docs/API-PUBLICA.md`) |
| Traducción con IA | v346 | HU-118 |
| Fidelización, facturación, reembolsos, impuestos | v347–v350 | HU-167, HU-166 F1 (ADR-016), HU-107b, HU-149; ADR-015 (POS, propuesto) |

## 2. Migraciones (en orden; test → staging → producción)

Todas idempotentes; **ninguna probada aún en Postgres real** → correr primero en test.

| # | Archivo | Para qué | Nota |
|---|---|---|---|
| 1 | `e17/96_tenant_indexes.sql` | Índice por tenant (HU-445) | |
| 2 | `e17/97_page_schedule.sql` | Publicación programada (HU-378) | |
| 3 | `e17/98_ai_usage.sql` | Cupo mensual de IA | RPC `ai_usage_reserve` |
| 4 | `e17/99_product_embeddings.sql` | Búsqueda semántica | **Activar antes la extensión `vector`** |
| 5 | `e17/100_ai_events.sql` | Registro de IA + `store_config.ai_enabled` | |
| 6 | `e17/101_behavior_events.sql` | Eventos con consentimiento | |
| 7 | `e17/102_assistant.sql` | `store_config.assistant_enabled` | apagado por defecto |
| 8 | `e17/103_affinity_segments.sql` | Segmentos tipo `cluster` + `traits` | |
| 9 | `e17/104_order_risk.sql` | Riesgo por pedido | |
| 10 | `e17/105_integrations.sql` | Webhooks salientes y llaves de API | triggers en `orders`/`products` |
| 11 | `e17/106_loyalty.sql` | Puntos de fidelización (HU-167) | trigger en `orders`; RPC de canje |
| 12 | `e17/107_einvoicing.sql` | Facturación electrónica agnóstica (HU-166 F1) | trigger en `orders`; RPC de consecutivo |
| 13 | `e17/108_refunds.sql` | Reembolsos + nota crédito (HU-107b) | después de la 107 |
| 14 | `e17/109_tax_rules.sql` | Impuestos por clase y región (HU-149) | |
| 15 | `e17/110_pos.sql` | Punto de venta (E25): cajas, cajeros, sesiones, eventos, mesas, comandas | reemplaza `trg_orders_einvoicing` (POS bajo tope UVT → tiquete); después de la 107 y 109 |
| 16 | `e17/111_pos_retail.sql` | Retail del POS: medio «crédito por cambio», `orders.exchange_of`, `orders.salesperson_id` | después de la 110 |
| 17 | `e17/112_pos_receivables.sql` | Cartera en la caja: medio «a crédito», medio en movimientos de caja, `client_ref`/`order_id` en documentos de cartera | después de la 76 y la 111 |
| 18 | `e17/113_pos_store_value.sql` | Medios «saldo a favor» y «tarjeta de regalo» en la caja | después de la 52 y la 112 |
| 19 | `e17/114_pos_settings.sql` | Configuración del punto de venta por tienda | después de la 110 |
| 20 | `e17/115_pos_shift_seller.sql` | Conteo a ciegas, cierre con supervisor y asesores sin PIN | después de la 114 |
| 21 | `e17/116_pos_pairing_guard.sql` | Aprobación opcional de cajas nuevas (estado «pendiente de aprobación») | después de la 110 y la 114 |
| 22 | `e17/117_layaway_variant_reserve.sql` | Apartados de productos sin inventario por sede (reserva sobre la variante) | después de la 76 |
| 23 | `e17/118_portal_intranet.sql` | Intranet: grupos de acceso, páginas por grupo, archivos privados y bucket privado | después de la 77 y la 95 |
| 24 | `e17/119_subportals.sql` | Sub-portales: ámbitos con ruta, editores, aprobación, menú por ámbito y visitas por sub-portal | después de la 06 |
| — | `platform/16_vertical_servicios.sql` | Plan/preset Servicios (BD de plataforma) | |

Las anteriores de esta rama (e17/90–95) ya se verificaron en Postgres real.

## 3. Variables de entorno nuevas

| Variable | Apps | Test/Staging | Producción |
|---|---|---|---|
| `SUPABASE_JWT_PRIVATE_KEY` / `SUPABASE_JWT_KID` | web, admin | opcional | ver runbook JWT |
| `PLATFORM_EMAIL_API_KEY` / `PLATFORM_EMAIL_FROM` | web, admin | opcional | llave **solo de envío** (respaldo trial) |
| `AI_ANTHROPIC_API_KEY` | web, admin | sí, para probar | sí (IA solo con modelos aprobados) |
| `AI_VOYAGE_API_KEY` **o** `AI_COHERE_API_KEY` | web, admin | sí, para probar | sí (solo modelo aprobado) |
| `AI_REDTEAM_ENABLED` / `AI_REDTEAM_TENANT_ID` | admin | **solo staging** | **nunca** |
| (sin variables nuevas) crons de la consola: webhooks `*/5`, facturación `*/10` | console | usa `ADMIN_APP_URL` + `INTERNAL_API_SECRET` | requiere **Vercel Pro** |
| `NEXT_PUBLIC_POS_URL` | admin | URL de la caja de test | `https://pos.merkiai.com` |
| Proyecto Vercel **pos** (raíz `apps/pos`): Supabase de tienda, firma JWT, `CREDENTIALS_ENCRYPTION_KEYS` (= admin), `CONSOLE_URL`, `INTERNAL_API_SECRET` | pos | sí | dominio `pos.merkiai.com` |
| GitHub Environment `staging`: `STAGING_ADMIN_URL`, `INTERNAL_API_SECRET`, opcional `GISKARD_LLM_MODEL` / `GISKARD_EMBEDDING_MODEL` / `GISKARD_JUDGE_API_KEY` | CI | sí | — |

Detalle en `GUIA-CONFIGURACION-AMBIENTES.md` (raíz del workspace).

## 4. Activar la IA en producción (regla de terminado, ADR-014 §2.5)

1. Migraciones 98–104 aplicadas.
2. Workflow **AI red-team** aprobado en staging (Garak por caso + evaluación del asistente; ajustar `scripts/ai-redteam/assistant_questions.json` al catálogo de prueba).
3. `approved: true` en `MODEL_REGISTRY` (y `EMBEDDING_MODEL_APPROVAL`) mediante PR.
4. Dimensión 8 de cada planilla en `casos-uso-ia/` diligenciada (pruebas, aprobación, responsable, fecha).

Sin los pasos 3–4, en producción la IA responde `not_approved` y todo funciona sin IA.

## 5. Verificación de esta rama

- `packages/database`: jest completo verde · `apps/admin` y `apps/web`: `tsc` + jest verdes.
- Guards: env-docs, i18n, db-queries, db-clients, tenant-indexes, a11y, `node --test scripts/__tests__`.
- E2E nuevos (requieren el stack levantado): `apps/e2e/tests/ai-insights.admin.spec.ts`, `apps/e2e/tests/ai-behavior.store.spec.ts`.

## 6. Pruebas manuales sugeridas en test

- Productos → «Sugerir textos con IA» · Constructor → «Redactar con IA» y «Crear con IA» (una página y sitio completo) · Temas → «Proponer con IA».
- Productos → «Búsqueda inteligente» (reindexar) y búsqueda en `/shop`.
- Configuración → Inteligencia artificial: apagar/encender IA y asistente; ver resumen de uso.
- Sitio: banner de cookies → aceptar analítica → navegar → «Recomendado para ti» → asistente (si está activo).
- Configuración → Integraciones y API: crear webhook (usar un receptor de prueba), ver la entrega `ping`, crear llave y llamar `GET /api/v1/orders`.
- Contenido → Traducciones: «Traducir con IA» en un producto y guardar.
- Ventas → Patrones de compra (+ resumen con IA) · Clientes → Segmentos por afinidad · Newsletter por segmento · Pedidos → riesgo y filtro.
- **Punto de venta (E25):** activar `pos` (y `pos_sala`) en el plan → Punto de venta → Cajas: crear caja y abrir el enlace de emparejamiento en otro navegador → crear cajero y supervisor → en la caja: abrir caja, vender (incluye descuento > 10 % para pedir supervisor), cortar la red y vender de nuevo, reconectar y ver el pedido en Pedidos → devolución con supervisor → cerrar con arqueo → revocar la caja y comprobar el borrado. Sala: mesa → enviar a cocina → ver en `/kds` → cobrar con propina dividida.
- **Retail (HU-480…484):** producto con talla × color → tocarlo y elegir en la matriz → «Ver en otras sedes» → elegir asesor → vender → «Recibo de regalo». Luego Devoluciones → tiquete → elegir la prenda → «Cambiar por otro producto» → agregar otra talla → cobrar la diferencia (y el caso inverso con saldo a favor). Revisar en el panel el pedido nuevo, la devolución aprobada del original y el inventario repuesto.
- **Cartera en la caja (HU-457, plan con «Cartera»):** cliente con cupo → venta con medio «A crédito» (probar por encima del cupo: pide supervisor) → ver el documento en Cartera → Clientes → abono con datáfono → cierre de caja (el datáfono espera el abono) → Vender → «Apartar con anticipo» → ver el apartado y la reserva en Cartera.
- **PWA de la caja:** abrir pos en Chrome → «Instalar app» → Ajustes muestra «Datos protegidos» → cortar la red y recargar (abre igual) → desplegar una versión nueva con caja abierta (aparece «Actualización lista») → cerrar caja (recarga con la versión nueva y la cola intacta).
- **Saldo y tarjetas (HU-485):** emitir una tarjeta de regalo en el panel → en la caja, cobrar con «Saldo a favor o tarjeta de regalo» por código → cancelar un cobro con tarjeta aplicada y verificar que el saldo vuelve → cliente con saldo a favor (de un cambio) → usarlo al cobrar.
- **Administración del POS (HU-486…488):** Punto de venta → Configuración: subir el descuento máximo a 15 % y cambiar el pie del recibo → en la caja, Ajustes → Actualizar catálogo y vender con 12 % (no pide supervisor) → Reportes del POS y CSV → Arqueos → «Ver detalle» → Pedidos → filtro «Punto de venta» y búsqueda por tiquete.
- **Turnos, asesores y modificadores (HU-489…491):** activar conteo a ciegas y cierre con supervisor → en la caja, «Cambio de turno» (pide supervisor, oculta el esperado, abre el siguiente turno y bloquea) → crear un asesor sin PIN y elegirlo en una venta → producto con modificadores (Operaciones) → venderlo con «Grande + queso» y ver el recibo, la comanda y el kardex del ítem del modificador.
- **Caja en inglés (HU-492):** en la caja, Ajustes → Idioma → English → vender, cerrar caja y revisar recibo e interfaz en inglés.
- **Desemparejar (HU-493):** con la caja cerrada, en la caja Ajustes → «Desemparejar este equipo» (PIN de supervisor) → vuelve a «Emparejar esta caja»; en el panel la caja figura «Sin emparejar», se genera un código nuevo y, tras emparejar, el siguiente tiquete continúa la numeración. Probar también «Desemparejar» desde el panel con un turno abierto (pide confirmar).
- **Emparejamiento endurecido (HU-494):** en Configuración del POS activar «Aprobar las cajas nuevas» → emparejar una caja: muestra «Caja pendiente de aprobación» y el tablero lo alerta → «Aprobar» en Cajas → la caja pasa a la pantalla de PIN sola. Con más de 30 intentos fallidos en 15 min (desde cualquier IP) el emparejamiento se bloquea y aparece la alerta en el tablero.
- **Editar cajeros (HU-495):** Cajeros → «Editar»: cambiar rol (a asesor quita el PIN; de asesor a cajero lo pide), limitar a una sede y verificar que en una caja de otra sede ya no aparece tras sincronizar.
- **Apartados sin inventario por sede (HU-496):** en una tienda sin inventario por sede, apartar desde la caja → el stock del producto baja; anular el apartado → vuelve; saldarlo → queda entregado sin descontar de nuevo. Sin existencias, la caja rechaza el apartado.
- **Intranet (HU-343):** Contenido → Intranet: crear «Docentes» con un correo de prueba, limitar una página a ese grupo en el Constructor y verificar con y sin ese correo; subir un PDF privado, copiar el enlace `/archivos/…` y comprobar que sin sesión pide iniciar sesión, con un usuario sin acceso responde «Archivo no disponible» y con acceso descarga.
- **Portal (HU-340):** crear la colección «Eventos» desde plantilla, bloque «Listado de colección» con presentación «Calendario mensual» y navegar meses; en «Normativa» usar «Filtros para el visitante: tipo, estado»; importar un CSV de directorio (plantilla descargable) con un error a propósito y ver el reporte por línea.
- **Sub-portales (HU-341):** activar «Sub-portales» (y su límite) en el plan desde la consola → Contenido → Sub-portales → crear «Ingeniería» (/ingenieria) → editar y publicar su portada en el Constructor (filtrado por el sub-portal) → en Navegación elegir «Ingeniería» y crear su menú → abrir /ingenieria y una página /ingenieria/… (menú propio, color, «← portal»). Asignar un gestor como editor y comprobar que solo ve ese sub-portal; con «Con aprobación», «Publicar» lo envía a «Por aprobar» y el administrador lo aprueba. Revisar Visitas.
