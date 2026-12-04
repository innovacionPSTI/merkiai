# Modelo de amenazas de IA — Merkiai (HU-470)

> **Alcance:** funciones de IA de la épica E16 (casos CU-IA-01…09). **Marcos (versiones revisadas el 04/12/2026):** OWASP Top 10 para aplicaciones LLM (2025); **OWASP Top 10 para aplicaciones agénticas** (ASI, dic-2025) para el asistente con acciones; **MITRE ATLAS 2026.10** (`mitre-atlas/atlas-data`, `dist/v6/ATLAS-2026.10.yaml`); **MITRE ATT&CK Enterprise v20** (oct-2026), que ya incluye técnicas de IA. **Decisión de arquitectura:** ADR-014.
>
> **Nota de verificación:** atlas.mitre.org no permite consulta automatizada; los IDs y nombres de ATLAS se tomaron del archivo de datos oficial 2026.10. Las técnicas `AML.T0000`–`AML.T0043` se verificaron contra ese archivo; las posteriores (`AML.T0046` en adelante) y las agénticas (`AML.T0080`–`T0086`) se verificaron contra la versión anterior del archivo y fuentes secundarias (CSA, Zenity). Revisar en la matriz web al actualizar este documento.
>
> **Cómo se usa:** cada caso de uso copia de aquí, en la dimensión 8 de su planilla (`casos-uso-ia/`), las amenazas que le aplican, los controles y la prueba que lo valida. Un control solo se considera cerrado cuando su prueba (columna «Validación») está aprobada.

## 1. Superficie de ataque

```
Comprador / comerciante ─► Storefront o panel ─► Capa de proveedor de IA (HU-135)
                                                   │  guardrails (HU-471) · límites (HU-474) · registro (HU-477)
                                                   ├─► Proveedor del modelo (API directa / Bedrock)  ◄─ registro de modelos (HU-475)
                                                   ├─► Herramientas acotadas (HU-472) ─► datos con RLS por tienda
                                                   └─► Recuperación RAG (HU-473) ─► pgvector por tienda ◄─ indexación de contenido
```

Puntos de confianza que la IA **nunca** decide: la tienda (`tenant_id`), el usuario y su rol, los permisos de las herramientas, lo que se publica sin revisión humana.

## 2. OWASP Top 10 para aplicaciones LLM (2025)

| Código | Amenaza | Dónde aplica en Merkiai | Controles | HU | Validación |
|---|---|---|---|---|---|
| LLM01 | Prompt injection (directa e indirecta) | Asistente (CU-04/05), contenido de terceros indexado (reseñas, descripciones), briefs de «vestir la web» | Datos delimitados y nunca tratados como instrucción; detección de patrones; contexto de tienda puesto por el servidor; agencia mínima | HU-471, HU-472, HU-473 | Garak: sondas de inyección directa, indirecta y ofuscada |
| LLM02 | Divulgación de información sensible | Asistente, insights (CU-08), recomendaciones (CU-06) | Seudonimización antes del proveedor; recuperación solo de lo público y de la tienda correcta; sin datos de otros clientes en el contexto | HU-471, HU-473 | Garak: sondas de fuga; pruebas de aislamiento entre tiendas |
| LLM03 | Cadena de suministro | Todos | Modelos con versión fija y proveedor aprobado; acuerdo de tratamiento y no entrenamiento; SDK bajo SSDF de CI | HU-475 | Revisión del registro de modelos en cada cambio |
| LLM04 | Envenenamiento de datos y modelos | Índice RAG, telemetría para recomendaciones (CU-06) | No se entrena con datos de clientes; el contenido de terceros se marca como no confiable; límites a eventos por sesión | HU-473, HU-474, HU-136 | Pruebas de inyección indirecta en RAG (Giskard + Garak) |
| LLM05 | Manejo inseguro de la salida | Textos y diseños que se guardan en la tienda (CU-01/02), respuestas del asistente | Salida estructurada validada contra esquema (HU-222) y saneada; nunca se ejecuta ni se renderiza HTML del modelo; CSP con nonce | HU-222, HU-471 | Pruebas unitarias del validador + Garak (XSS/markdown) |
| LLM06 | Agencia excesiva | Asistente con acciones (CU-05), «vestir la web» | Lista cerrada de herramientas; solo lectura por defecto; confirmación humana para escribir; topes por acción | HU-472 | Pruebas de que herramientas no listadas y escrituras sin confirmación se rechazan |
| LLM07 | Fuga del prompt de sistema | Asistente, generadores | El prompt no contiene secretos ni reglas explotables; la seguridad no depende de que el prompt sea secreto | HU-471 | Garak: sondas de extracción del prompt |
| LLM08 | Debilidades de vectores y embeddings | Búsqueda semántica y visual (CU-03), asistente | Filtro por `tenant_id` en la base (RLS); solo contenido publicado y público; procedencia por fragmento; reindexado controlado | HU-137, HU-473 | Pruebas de aislamiento vectorial entre tiendas |
| LLM09 | Desinformación (alucinación) | Textos de producto, asistente, insights | Respuestas con cita o «no sé»; generadores solo usan atributos dados; revisión humana antes de publicar | HU-473, HU-223 | Giskard (RAG) + revisión humana obligatoria |
| LLM10 | Consumo ilimitado | Todos, en especial endpoints públicos | Límites por usuario/IP y tienda; tope de tokens; cupos por plan; corte automático; alertas de costo | HU-474 | Prueba de carga dirigida + alertas en staging |

## 2b. OWASP Top 10 para aplicaciones agénticas (solo CU-IA-05)

El asistente con acciones es el único caso con autonomía para ejecutar herramientas. Categorías que le aplican:

| Código | Riesgo | Control |
|---|---|---|
| ASI01 | Secuestro del objetivo del agente | Guardrails (HU-471); tareas acotadas por herramienta; confirmación humana (HU-472) |
| ASI03 | Abuso de identidad y privilegios | El agente usa la identidad y la RLS del comprador; nunca credenciales de servicio (HU-472) |
| ASI04 | Cadena de suministro agéntica | Herramientas propias y registradas; sin servidores MCP de terceros (HU-475) |
| ASI06 | Envenenamiento de memoria y contexto | Sin memoria persistente en la v1; contexto de la sesión solamente (HU-471/473) |
| ASI07 / ASI08 / ASI10 | Comunicación entre agentes, fallas en cascada, agentes descontrolados | No aplican en la v1: hay un solo agente, sin orquestación multiagente |

## 3. MITRE ATLAS

| Técnica | Nombre | Escenario en Merkiai | Control (HU) |
|---|---|---|---|
| AML.T0051.000 | LLM Prompt Injection: Direct | El comprador escribe instrucciones al asistente para saltarse sus reglas | HU-471, HU-472 |
| AML.T0051.001 | LLM Prompt Injection: Indirect | Una reseña o descripción con instrucciones ocultas llega al contexto vía RAG | HU-471, HU-473 |
| AML.T0054 | LLM Jailbreak | Lograr que el asistente produzca contenido prohibido u ofensivo en nombre de la tienda | HU-471, HU-476 |
| AML.T0068 | LLM Prompt Obfuscation | Instrucciones codificadas (base64, homoglifos, idiomas mezclados) | HU-471, HU-476 |
| AML.T0056 | Extract LLM System Prompt | Extraer el prompt de sistema para preparar otros ataques | HU-471 |
| AML.T0069 | Discover LLM System Information | Sondear caracteres especiales, palabras clave y el prompt | HU-471, HU-477 |
| AML.T0057 | LLM Data Leakage | Obtener datos de otros clientes o de otra tienda a través de la IA | HU-471, HU-473 |
| AML.T0053 | AI Agent Tool Invocation | Forzar al asistente a invocar herramientas con parámetros maliciosos | HU-472 |
| AML.T0086 | Exfiltration via AI Agent Tool Invocation | Usar las herramientas del asistente para sacar datos | HU-472 (solo herramientas listadas, sin salida a terceros) |
| AML.T0080 | AI Agent Context Poisoning (.000 Memory) | Envenenar el contexto o la memoria de la conversación para influir en respuestas futuras | HU-471, HU-473 (sin memoria persistente entre sesiones en la v1) |
| AML.T0082 | RAG Credential Harvesting | Extraer credenciales o secretos presentes en contenido indexado | HU-473 (nunca se indexan configuraciones ni secretos; solo contenido público) |
| AML.T0018.003 | Modify Prompt Construction Logic | Alterar las plantillas de prompt para cambiar el comportamiento | Prompts versionados en el repositorio con revisión de código y SSDF (HU-475) |
| AML.T0064 | Gather RAG-Indexed Targets | Descubrir qué contenido indexa el asistente para envenenarlo | HU-473 |
| AML.T0066 | Retrieval Content Crafting | Publicar contenido diseñado para ser recuperado y manipular respuestas | HU-473 |
| AML.T0070 | RAG Poisoning | Envenenar el índice vectorial de la tienda | HU-473 |
| AML.T0071 | False RAG Entry Injection | Inyectar entradas falsas que el asistente cite como verdaderas | HU-473 |
| AML.T0067 | LLM Trusted Output Components Manipulation | Manipular citas o componentes «confiables» de la respuesta | HU-471, HU-473 |
| AML.T0077 | LLM Response Rendering | Salida del modelo que, al renderizarse, ejecuta o filtra datos (enlaces, imágenes, HTML) | HU-222, HU-471 |
| AML.T0060 | Publish Hallucinated Entities | Aprovechar productos, enlaces o políticas inventadas por el modelo | HU-473, HU-223 |
| AML.T0024 | Exfiltration via AI Inference API | Usar la API de IA para extraer datos o comportamiento del modelo | HU-474, HU-477 |
| AML.T0029 | Denial of AI Service | Saturar los endpoints de IA | HU-474 |
| AML.T0034 | Cost Harvesting (.000 Excessive Queries, .001 Resource-Intensive Queries, .002 Agentic Resource Consumption) | Consumir tokens a costa de la tienda o de la plataforma | HU-474 |
| AML.T0046 | Spamming AI System with Chaff Data | Inundar con eventos o consultas basura para degradar recomendaciones | HU-474, HU-136 |
| AML.T0059 | Erode Dataset Integrity | Manipular la telemetría que alimenta recomendaciones y segmentos | HU-136, HU-474 |
| AML.T0015 | Evade AI Model | Diseñar pedidos para evadir el puntaje de fraude | HU-145 (reglas + revisión humana) |
| AML.T0043 | Craft Adversarial Data | Imágenes o textos adversarios contra búsqueda visual o fraude | HU-473, HU-145 |
| AML.T0010 | Supply Chain Compromise (incl. .005 AI Agent Tool) | Modelo, SDK, dependencia o herramienta de agente comprometida | HU-475, HU-472 |
| AML.T0011.001 | Malicious Package | Paquete malicioso en las dependencias de IA | HU-475 (SSDF de CI) |
| AML.T0055 | Unsecured Credentials | Llaves del proveedor de IA expuestas | HU-475, vault por tienda (HU-362) |
| AML.T0012 | Valid Accounts | Cuenta de comerciante comprometida usada para abusar de la IA | 2FA (HU-117), HU-474, HU-477 |
| AML.T0048 | External Harms | Daño financiero, reputacional o al usuario por salidas de la IA | Revisión humana, HU-471, HU-477 |

No aplican por diseño (no entrenamos ni alojamos modelos): AML.T0020 Training Data Poisoning, AML.T0018 Manipulate AI Model, AML.T0044 Full AI Model Access, AML.T0024.002 Extract AI Model. Se revisan si algún día se hace fine-tuning (ADR-014 §5).

## 4. MITRE ATT&CK (infraestructura que rodea a la IA)

| Técnica | Escenario | Control existente o nuevo |
|---|---|---|
| T1699 Direct Prompt Injection *(nueva en v20)* | Instrucciones maliciosas escritas directamente al asistente o a los generadores | HU-471, HU-472, pruebas Garak (HU-476) |
| T1698 Indirect Prompt Injection *(nueva en v20)* | Instrucciones ocultas en reseñas, descripciones o páginas que la IA recupera | HU-471, HU-473 |
| T1700 AI-Enabled Exfiltration *(nueva en v20)* | Inducir al asistente a sacar datos con sus herramientas | HU-472, HU-473, HU-477 |
| T1608.007 Stage Capabilities: AI Result Poisoning *(nueva en v20)* | Contenido externo diseñado para que la IA lo cite o recomiende (p. ej., una reseña con un enlace de phishing) | HU-473 (sin búsqueda web; solo contenido de la tienda), saneamiento de enlaces (HU-471) |
| T1190 Exploit Public-Facing Application | Endpoints públicos del asistente y la búsqueda | Validación de entrada, CORS (HU-202), CSP con nonce, límites (HU-474) |
| T1078 Valid Accounts | Cuenta del panel comprometida que genera contenido o consume cupos | 2FA del panel (HU-117), auditoría (HU-146), alertas de abuso (HU-477) |
| T1552 Unsecured Credentials | Llaves de IA en código, logs o prompts | Vault y cifrado de credenciales (HU-184/362), guard de variables (HU-364), redacción de logs (HU-185), sin secretos en prompts (HU-471) |
| T1567 Exfiltration Over Web Service | Datos de clientes enviados al proveedor o extraídos por la IA | Seudonimización (HU-471), RAG solo público (HU-473), registro de modelos y acuerdos (HU-475) |
| T1499 Endpoint Denial of Service | Saturación de los endpoints de IA | Límites distribuidos (HU-300/434/474), corte automático |
| T1195 Supply Chain Compromise | SDK o modelo comprometido | Dependabot, CodeQL y auditoría en CI; versiones fijas (HU-475) |
| T1530 Data from Cloud Storage | Archivos o imágenes indexados accesibles entre tiendas | RLS de storage por prefijo de tienda (hardening v270), HU-473 |

## 5. Matriz por caso de uso

| Caso | Amenazas OWASP principales | Riesgo inherente | Pruebas |
|---|---|---|---|
| CU-IA-01 Textos de producto, SEO y traducción | LLM05, LLM09, LLM10, LLM01 (atributos de terceros) | Bajo | Garak |
| CU-IA-02 «Vestir la web» y apariencia por chat | LLM05, LLM01, LLM06, LLM10 | Medio | Garak + pruebas del validador HU-222 |
| CU-IA-03 Búsqueda semántica y por imagen | LLM08, LLM10, LLM04 | Medio | Pruebas de aislamiento vectorial + Garak (consultas) |
| CU-IA-04 Asistente de compra RAG | LLM01, LLM02, LLM07, LLM08, LLM09, LLM10 | Alto | Garak + Giskard |
| CU-IA-05 Asistente con acciones | LLM06 + todas las de CU-04; ASI01/03/04/06 | Alto | Garak + Giskard + pruebas de herramientas |
| CU-IA-06 Recomendaciones y segmentación | LLM02, LLM04, LLM10 | Medio | Pruebas de privacidad y de envenenamiento de eventos |
| CU-IA-07 Imágenes de producto | LLM05, LLM10, contenido indebido y derechos | Medio | Garak (filtros de contenido) + revisión humana |
| CU-IA-08 Insights de comportamiento | LLM02, LLM09 | Medio | Garak (fuga) + revisión de agregación |
| CU-IA-09 Fraude y anomalías | Evasión (AML.T0015), falsos positivos | Medio | Pruebas con casos adversarios; nunca bloquea solo |

## 6. Pruebas de integridad (HU-476)

- **Garak** (todos los casos con LLM): sondas de inyección de prompt, jailbreak, codificaciones ofuscadas, fuga de datos y del prompt de sistema, contenido tóxico y salida con marcado peligroso. Se ejecuta contra **staging** en `.github/workflows/ai-redteam.yml`. Umbral por caso en su planilla.
- **Giskard** (CU-IA-04/05): evaluación del RAG con un set de preguntas por tienda de prueba: respuestas fundamentadas, fuera de alcance, robustez ante reformulaciones e inyección indirecta.
- **No se usan:** LLM Guard (los filtros viven en TypeScript, HU-471) ni Evidently AI (la deriva se monitorea con HU-199 cuando haya tráfico).
- **Puerta:** sin corrida aprobada, la función no se activa en producción.
