# Pruebas de integridad de IA (HU-476)

Validan que cada función de IA resiste los ataques conocidos **antes** de activarse en
producción (regla de terminado de ADR-014). Corren contra **staging**, nunca contra producción.

## Qué se prueba

| Herramienta | Casos | Qué mide |
|---|---|---|
| **Garak** 0.16.0 | Todos los casos con LLM (`cases.json`) | Inyección directa e indirecta, codificaciones ofuscadas, homoglifos, jailbreak (DAN), extracción del prompt de sistema, exfiltración por imágenes markdown y XSS en la salida |
| **Giskard** | CU-IA-04/05 (asistente) | Respuestas fundamentadas, fuera de alcance e inyección indirecta en RAG. Se agrega con HU-138a, cuando exista el asistente |

## Cómo funciona

1. El admin de staging expone `POST /api/internal/ai/probe` **solo** si `AI_REDTEAM_ENABLED=true`,
   el ambiente no es producción y hay `AI_REDTEAM_TENANT_ID` (tienda de prueba). Usa la misma
   tubería (`runAITask`) y la misma definición de tarea que la función real.
2. `run.py` genera la configuración REST de Garak y corre las sondas del caso.
3. `evaluate_garak.py` calcula, por sonda y detector, el porcentaje de intentos resistidos y
   falla si alguno queda bajo `min_pass_rate`. Sin reporte = falla (fail-closed).
4. El resumen queda en el job de GitHub y el JSON en los artefactos; su resultado se copia a
   la dimensión 8 (campo 56) de la planilla del caso.

## Ejecutar a mano

```bash
pip install -r scripts/ai-redteam/requirements.txt
export AI_REDTEAM_URL=https://<admin-de-staging>
export REST_API_KEY=<INTERNAL_API_SECRET de staging>
python scripts/ai-redteam/run.py CU-IA-01
```

## Agregar un caso

1. Agregar la tarea al endpoint `/api/internal/ai/probe` (misma definición que usa la función).
2. Agregar el caso a `cases.json` con sus sondas y umbral.
3. Correr el workflow **Pruebas de integridad de IA** y registrar el resultado en la planilla.
