# PCI DSS 4.0.1 · Alcance SAQ A y evidencia de conformidad (HU-186)

> **Propósito.** Documentar por qué Merkiai califica para el cuestionario **SAQ A**, qué controles lo sostienen, qué evidencia hay que guardar y qué cambio lo rompería. Sirve para la atestación anual ante el adquirente o la pasarela (AOC firmada por el comercio).
> **Revisión:** anual, o antes si cambia cualquier flujo de pago. Dueño: responsable de seguridad de ParqueSoft TI / Merkiai.
> **Importante:** este documento es la base técnica. La firma del SAQ y del AOC la hace cada comercio responsable (cada tienda para sus ventas; Merkiai para el cobro de sus planes). Ante duda de elegibilidad, consulten a su adquirente o a un QSA.

---

## 1. Dos contextos de pago, dos responsables

| Contexto | Quién es el comercio | Cómo se paga | Cuestionario |
|---|---|---|---|
| **Ventas de cada tienda** (storefront) | Cada tenant, con **su propia cuenta** en la pasarela | **Redirección** a la página de pago de la pasarela (Wompi, Mercado Pago, Bold, Tu Compra, Stripe Checkout, PayPal) | **SAQ A** del tenant |
| **Cobro de planes Merkiai** (panel → Plan y facturación) | **Merkiai** | **Formulario incrustado de PayZen** (campos de tarjeta en *iframes* de PayZen; 3DS en sus iframes) | **SAQ A** de Merkiai (campos alojados por el proveedor) |

Merkiai, como plataforma, **no es proveedor de servicios de pago** para las tiendas: nunca recibe, transmite ni almacena datos de tarjeta de los compradores. Cada tienda contrata su pasarela y las credenciales se guardan cifradas (HU-184).

---

## 2. Alcance: dónde NO hay datos de tarjeta (AC-1)

**Storefront (tiendas)**
- El checkout crea el pedido y **redirige** a la pasarela; el comprador escribe la tarjeta **en el dominio de la pasarela**. El resultado vuelve por **webhook firmado** (servidor a servidor) y por la URL de retorno (que solo muestra estado; no es fuente de verdad).
- PSE, Nequi, Daviplata y referenciado (Tu Compra) no involucran tarjeta; tarjeta en Tu Compra = redirección.
- Lo único que Merkiai guarda del pago: referencia/ID de transacción, estado, método y montos. **Nunca** PAN, CVV, fecha de expiración ni banda.
- La CSP del storefront **no autoriza** scripts, iframes ni conexiones a pasarelas; solo aparecen como `form-action` (destino de redirección).

**Panel (cobro de planes Merkiai)**
- `apps/admin/src/app/facturacion/PayzenCheckout.tsx`: pide un `formToken` al servidor y monta `.kr-smart-form`; los campos de tarjeta y 3DS viven en **iframes de PayZen**. El estado real llega por **IPN firmada** (`/api/billing/payzen/ipn` en la consola).
- El JS de PayZen se carga desde `static.payzen.lat` con CSP con *nonce* + `strict-dynamic`; ningún otro origen puede inyectar scripts.

**Diagrama de flujo (tiendas):** Comprador → `POST /api/checkout` (pedido `pending`, sin datos de tarjeta) → **redirect** a pasarela → pasarela → **webhook firmado** → `applyStockForOrder` / correo → página de confirmación (lee el estado del pedido).

---

## 3. Checklist SAQ A → controles y evidencia (AC-2)

| Requisito SAQ A (v4.0.1) | Cómo se cumple | Evidencia (dónde) |
|---|---|---|
| **2.2.2 / 8.3** Cuentas por defecto y credenciales | Sin cuentas compartidas; identidad por proveedor (Hexclave/Stack Auth); 2FA exigible | `docs/SEGURIDAD-CUMPLIMIENTO.md` §2; HU-117 (`ADMIN_REQUIRE_2FA`, `CONSOLE_REQUIRE_2FA`) |
| **3.1–3.3** No almacenar datos sensibles de autenticación | No existen campos ni columnas de PAN/CVV; webhooks guardan solo referencia/estado | Guardarraíl `payment-scripts-integrity.test.ts` (sin campos de tarjeta ni lectura de PAN en APIs); esquema `orders` |
| **4.2.1** Cifrado en tránsito | Solo HTTPS (Vercel) + HSTS 2 años con *preload* | `apps/web/next.config.ts` (`Strict-Transport-Security`) |
| **6.4.3** Scripts en la página de pago | Tiendas: sin scripts de pasarela (redirección). Panel: un solo script (PayZen) autorizado por CSP con nonce; inventario abajo | CSP `apps/web/src/lib/csp.ts`, `apps/admin/src/lib/csp.ts`; §4 |
| **8.2 / 8.4** Acceso único y MFA a la administración | Usuarios nominativos; MFA en panel y consola | HU-117; Hexclave (MFA por usuario) |
| **9.4** Medios físicos con datos de tarjeta | No aplica: no hay datos de tarjeta en ningún medio | — |
| **10 (base)** Registro de eventos de seguridad | Auditoría append-only de acciones sensibles; retención ≥ 1 año | HU-146 (`audit_log`), HU-185 (retención 400 días) |
| **11.6.1** Detección de cambios en la página de pago | Tiendas: no aplica (no hay página de pago propia). Panel: CSP estricta + revisión en cada cambio de `PayzenCheckout.tsx`/CSP (code review obligatorio por branch protection) | `docs/CICD.md`; branch protection en `main/develop/test` |
| **12.8** Gestión de proveedores (TPSP) | Registro de pasarelas con su AOC vigente (§5) y responsabilidades | Este documento §5 |
| **12.10.1** Respuesta a incidentes | Plan de respuesta a incidentes | `docs/politicas/` (respuesta a incidentes) |
| Gestión de llaves de integraciones | Credenciales de pasarela cifradas (AES-256-GCM, llavero rotable) | HU-184; runbook `SEGURIDAD-CUMPLIMIENTO.md` §5 |

---

## 4. Inventario de scripts en páginas con pago (6.4.3)

| Página | Script | Origen | Justificación | Autorización |
|---|---|---|---|---|
| Storefront `/checkout` | Ninguno de pasarela | — | Pago por redirección | La CSP lo impide (prueba automática) |
| Panel `/facturacion` | Krypton client (PayZen) V4.0 | `static.payzen.lat` | Formulario de campos alojados para cobrar planes | CSP con nonce + `strict-dynamic`; cambios solo por PR revisado |
| Ambos | Scripts propios de Next.js (con nonce) | mismo origen | Aplicación | CSP con nonce por petición |

Cualquier script nuevo en estas páginas requiere: actualizar esta tabla, justificar y pasar revisión.

---

## 5. Registro de AOC de proveedores (AC-3)

Pedir la **Attestation of Compliance (AOC) de proveedor de servicios** vigente a cada pasarela y archivarla (fuera del repo, en el gestor documental de la empresa). Vigencia: 1 año; renovar al vencer.

| Proveedor | Uso | Dónde pedirla | AOC recibida | Vence | Archivo |
|---|---|---|---|---|---|
| Wompi (Bancolombia) | Pagos de tiendas | Soporte comercial de Wompi / panel de comercios | ☐ | | |
| Mercado Pago | Pagos de tiendas | Centro de ayuda para desarrolladores / ejecutivo de cuenta | ☐ | | |
| Bold | Pagos de tiendas | Soporte Bold (correo de comercios) | ☐ | | |
| Stripe | Pagos internacionales de tiendas (HU-108) | Dashboard de Stripe → Settings → Compliance (AOC PCI de Stripe) | ☐ | | |
| PayPal | Pagos internacionales de tiendas (HU-108) | Centro de seguridad de PayPal (AOC PCI de PayPal) | ☐ | | |
| Tu Compra | Pagos de tiendas | Ejecutivo comercial Tu Compra | ☐ | | |
| PayZen (Lyra) | Cobro de planes Merkiai | Soporte PayZen / Lyra Collect | ☐ | | |
| Vercel | Hosting (no procesa tarjeta) | trust.vercel.com (SOC 2 / ISO; PCI como referencia) | ☐ | | |
| Supabase | Base de datos (no almacena tarjeta) | supabase.com/security (SOC 2) | ☐ | | |

> Vercel y Supabase no están en el flujo de datos de tarjeta; se registran por completitud del inventario de proveedores (12.8).

---

## 6. Guardarraíl: qué rompe el SAQ A (AC-4)

Pasar a **SAQ A-EP** (o D) ocurre si se introduce cualquiera de estos cambios **en el storefront**:
- Un widget/JS de pasarela incrustado en el checkout (p. ej. Wompi Widget, Mercado Pago Bricks, Bold embebido).
- Campos de tarjeta propios o un formulario que envíe datos de tarjeta desde nuestro dominio.
- Una API que reciba PAN/CVV.

**Detección automática (CI):** `apps/web/src/lib/__tests__/payment-scripts-integrity.test.ts` falla si:
1. la CSP autoriza scripts/iframes/conexiones a dominios de pasarela;
2. un componente carga JS o iframe de una pasarela;
3. aparece un campo de tarjeta (`autocomplete="cc-number"`, `name="cvv"`…) en el storefront o una API lee PAN/CVV.

Si una necesidad de negocio exige uno de esos cambios: abrir un ADR, reevaluar el alcance (inventario + SRI + monitoreo de cambios de 6.4.3/11.6.1) y actualizar este documento antes del merge.

---

## 7. Tareas anuales (checklist del responsable)

- [ ] Re-confirmar que los flujos de pago siguen siendo redirección (tiendas) y campos alojados (planes).
- [ ] Renovar las AOC de la §5.
- [ ] Revisar el inventario de scripts (§4) contra la CSP vigente.
- [ ] Verificar MFA activo en panel y consola para todo el equipo.
- [ ] Revisar la retención y el acceso a `audit_log`.
- [ ] Completar y firmar el SAQ A de Merkiai (planes) y orientar a las tiendas a firmar el suyo con su adquirente.
