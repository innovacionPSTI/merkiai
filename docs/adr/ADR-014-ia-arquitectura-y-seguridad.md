# ADR-014 · IA en Merkiai: arquitectura, proveedores por tarea y seguridad

> **Estado:** Aceptado (dic-2026). **Cierra:** spike HU-231. **Épica:** E16. **HU:** HU-135, HU-137, HU-222, HU-225 y HU-470…477.
> **Relacionado:** ADR-004 (registry de integraciones), ADR-007 (vault), ADR-013 (patrón de proveedor por tienda), `docs/ia/MODELO-AMENAZAS-IA.md`, `Plantilla_Caso_Uso_IA_Merkiai.xlsx` y `casos-uso-ia/`.

## 1. Contexto

E16 agrupa 19 historias de IA (contenido, búsqueda, asistente, personalización, imágenes, fraude). Ninguna está construida. Antes de empezar hay que fijar: cómo se conectan los modelos, qué modelo usa cada tarea, cómo se protege una plataforma multi-tenant de las amenazas propias de los LLM y qué evidencia se exige para publicar una función de IA.

## 2. Decisión

### 2.1 Capa de proveedor de IA (HU-135)

- Interfaz `AIProvider` con capacidades separadas: `generate` (texto/estructurado), `embed` (texto e imagen), `image` (generación/edición). Mismo patrón de registry que pagos, envíos y correo.
- **Modelo por tarea**, no un proveedor único: cada caso de uso declara su tarea y el registro de modelos (HU-475) resuelve proveedor y versión exacta.
- **Plataforma por plan:** API directa por defecto; Bedrock/Vertex como opción enterprise (residencia de datos, red privada, marketplace), elegible por entitlement.
- Toda llamada pasa por la misma tubería: **guardrails de entrada → límites y cupos → proveedor → validación y saneamiento de salida → registro**. Ninguna función llama al proveedor directamente.

### 2.2 Modelo por tarea (orientativo; la versión exacta vive en el registro)

| Tarea | Nivel | Primera opción | Alternativa |
|---|---|---|---|
| Textos, SEO, traducción | Rápido | Claude Haiku | Modelos «mini/flash» |
| Diseño estructurado («vestir la web»), análisis | Medio-alto | Claude Sonnet | GPT de gama media |
| Asistente RAG | Rápido, escala a medio | Haiku → Sonnet | Gemini Flash |
| Asistente con acciones | Medio-alto, uso de herramientas | Sonnet | — |
| Embeddings de texto | Multilingüe | Cohere Embed o Voyage (prueba con catálogo real) | Gemini Embedding; abierto (BGE-M3) |
| Embeddings de imagen | Multimodal | Gemini Embedding / Cohere multimodal | CLIP/SigLIP abiertos |
| Imágenes de producto | Generación/edición | OpenAI o Google (imagen) | Flux / Stable Diffusion |
| Fraude | ML clásico | Reglas + puntaje propio | LLM solo para explicar |

Precios y versiones se confirman en las páginas oficiales al registrar cada modelo; un cambio de modelo exige re-ejecutar pruebas (HU-475/476).

### 2.3 Datos

- **Prompt + RAG**, nunca fine-tuning con datos de clientes (por ahora). El RAG vive en pgvector **dentro de la celda de la tienda**, filtrado por `tenant_id` con RLS.
- Solo se indexa contenido **publicado y público**; el contenido de terceros (reseñas) se marca como no confiable.
- Datos personales: se seudonimizan antes de salir hacia el proveedor cuando la tarea no los necesita. Solo proveedores con acuerdo de tratamiento y política de **no entrenamiento**.

### 2.4 Seguridad (HU-471…477)

Controles transversales mapeados a OWASP Top 10 LLM 2025, OWASP Top 10 agéntico (ASI) para el asistente con acciones, MITRE ATLAS 2026.10 y MITRE ATT&CK v20 (que incorpora inyección de prompt directa/indirecta, exfiltración con IA y envenenamiento de resultados de IA) en `docs/ia/MODELO-AMENAZAS-IA.md`. El modelo se revisa con cada versión mensual de ATLAS y cada versión de ATT&CK:

1. **Guardrails** (HU-471): datos de terceros delimitados como datos; detección de inyección; sin secretos en prompts; salida validada contra esquema (HU-222) y saneada, fail-closed.
2. **Agencia mínima** (HU-472): herramientas en lista cerrada, contexto de tienda y rol puesto por el servidor, solo lectura por defecto, confirmación humana para escribir.
3. **RAG seguro** (HU-473): aislamiento por tienda en la base, procedencia, respuestas con cita o «no sé».
4. **Consumo acotado** (HU-474): límites por usuario y tienda, tope de tokens, cupos por plan (HU-225), corte automático, alertas de costo.
5. **Registro de modelos** (HU-475): versión fija, proveedor y garantías de datos aprobados.
6. **Pruebas de integridad** (HU-476): **Garak** para todos los casos con LLM; **Giskard** para los casos RAG (CU-IA-04/05). LLM Guard y Evidently AI no se adoptan (ver modelo de amenazas §6).
7. **Trazabilidad y transparencia** (HU-477): registro redactado, alertas de abuso, marca «generado por IA», IA desactivable por tienda.

### 2.5 Gobierno: regla de terminado

Una función de IA **no se activa en producción** sin:

1. su planilla de caso de uso diligenciada (8 dimensiones) en `casos-uso-ia/`;
2. los controles de HU-471…475 aplicados según su perfil de amenazas;
3. la última corrida de pruebas de integridad aprobada (HU-476);
4. la aprobación registrada en la dimensión 8 (responsable y fecha).

## 3. Orden de implementación

HU-470 (este ADR, modelo de amenazas, planillas) → HU-135 + HU-222 → HU-471/474/475 → HU-476 (Garak) → IA-01/HU-223 (primera función) → HU-137/473/119 → HU-477/HU-136 → HU-138a (+ Giskard, HU-472) → HU-224 → HU-138b, HU-144, HU-145.

## 4. Alternativas descartadas

- **Un solo proveedor para todo:** más simple, pero peor costo/calidad en embeddings e imágenes y dependencia total.
- **Self-host de modelos abiertos:** costo fijo de GPU y operación sin volumen que lo justifique.
- **Filtros en un servicio Python (LLM Guard):** duplica infraestructura y latencia; los filtros necesarios se implementan en TypeScript en la capa de proveedor.
- **Publicar funciones de IA sin planilla ni pruebas:** el riesgo multi-tenant (fuga entre tiendas, contenido falso en nombre de la tienda) no lo permite.

## 5. Consecuencias y revisión

- **Positivas:** cada función nace con controles y evidencia; los controles se heredan de la capa de proveedor; cambiar de modelo es configuración + pruebas.
- **Costos:** las pruebas de integridad consumen tokens en staging; se ejecutan al cambiar prompt, modelo o herramientas, no en cada commit.
- **Revisar este ADR si:** se decide hacer fine-tuning (reabre AML.T0020/T0018), se aloja un modelo propio, o un cliente exige residencia de datos (activar la opción Bedrock/Vertex por plan).
