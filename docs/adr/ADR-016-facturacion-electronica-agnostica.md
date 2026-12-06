# ADR-016 · Facturación electrónica agnóstica al proveedor tecnológico

> **Estado:** Aceptado (dic-2026) para la F1 (costuras). **HU:** HU-166 (E6). **Relacionado:** ADR-004 (instancias de integración), HU-184 (cifrado de credenciales), HU-149 (impuestos por producto), HU-107b (reembolsos y notas crédito), ADR-015 (POS).

## 1. Contexto

Las tiendas en Colombia deben emitir un documento electrónico validado por la autoridad fiscal por cada venta: factura electrónica de venta, o documento equivalente (tiquete POS) en el mostrador bajo un tope en UVT. Ese documento lo firma y transmite un **proveedor tecnológico**. Aún no se ha elegido proveedor y es probable que distintas tiendas usen distintos proveedores.

## 2. Decisión

1. **Merkiai no habla con la autoridad fiscal.** Arma un **documento canónico** (`FiscalDocument`: emisor, comprador, líneas con impuesto, totales, numeración, referencia) y lo entrega al proveedor activo de la tienda, que es una integración más (`integration_instances`, kind `invoicing`).
2. **Contrato único** `InvoicingProvider` (`emit`, `status`, `verify`) con resultados normalizados:
   - `issued`: emitido, con CUFE/CUDE, PDF y QR.
   - `pending`: en validación, se consulta luego.
   - `rejected`: datos inválidos; no se reintenta hasta corregir.
   - `error`: falla transitoria; se reintenta con espera creciente.
3. **Agregar un proveedor** son tres pasos, sin tocar el resto:
   - una entrada en `INVOICING_PROVIDERS` (registry);
   - una clase que implemente el contrato;
   - un caso en `getInvoicingProvider`.
4. **Proveedor `simulado`** para probar el flujo completo, **bloqueado en producción** en el panel y en el trabajador. Así nunca se da por emitida una factura que no existe.
5. **Emisión desacoplada de la venta.**
   - Al aprobarse el pago, un trigger **encola** el documento.
   - Un trabajador (cron de la consola cada 10 min → `/api/internal/einvoicing/process` del admin) le asigna número, arma el documento y lo entrega.
   - La venta nunca espera a la autoridad fiscal.
6. **Numeración atómica.**
   - Resoluciones por tipo de documento: prefijo, rango, vigencia y clave técnica cifrada.
   - La RPC `allocate_fiscal_number` asigna el consecutivo con bloqueo de fila.
   - El número se asigna al emitir, no al encolar, y se conserva en los reintentos.
   - El panel alerta cuando un rango está por agotarse, agotado, vencido o por vencer.
7. **Datos del comprador.**
   - En el checkout se puede pedir factura con datos propios (`orders.billing`, validando el NIT y su dígito de verificación).
   - Si no, se emite a consumidor final.
8. **Tipo de documento.**
   - Las ventas en línea emiten factura.
   - El tiquete POS aplica solo en el mostrador (canal `pos`, ADR-015), bajo el tope configurable en UVT y si el comprador no pidió factura.
9. **Impuestos (provisional hasta HU-149).**
   - Cada línea usa `tax_rate` del ítem si existe; si no, la tarifa por defecto de la tienda, con precios con o sin impuesto incluido.
   - El envío es una línea más.
   - Descuentos y saldo a favor se reparten en proporción, y el redondeo se ajusta en la última línea para que la suma sea el total cobrado.
10. **Respuesta del proveedor saneada** antes de guardarse: sin tokens, firmas ni certificados. Todas las acciones del panel quedan en la auditoría.

## 3. Fuera de la F1

- Proveedores reales: se elegirán con base en API, entorno de pruebas, costos y soporte de tiquete POS y notas crédito.
- Notas crédito automáticas desde devoluciones y reembolsos (HU-107b). El modelo ya las contempla (`credit_note`, `related_document_id`).
- PDF y envío al comprador en Mi cuenta y por correo.
- Impuesto por producto (HU-149).
- Contingencia sin conexión del POS (ADR-015 §2.9).

## 4. Consecuencias

- Cambiar o agregar un proveedor es trabajo acotado.
- Los datos, la numeración y la cola se prueban hoy de punta a punta con el simulado.
- Hasta conectar un proveedor real, en producción los documentos quedan **pendientes** con un motivo visible: no se pierden y se emiten al conectarlo.
- Los requisitos normativos (tipos de documento, tope POS, contingencia) deben confirmarse con un contador antes de salir a producción.
