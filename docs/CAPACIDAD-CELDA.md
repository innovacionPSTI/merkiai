# Capacidad de la celda compartida (HU-445)

Procedimiento para medir cuántos comercios soporta una celda compartida, fijar
`capacity_limit`, definir alertas y calcular el costo por comercio. Se ejecuta en
**staging**, nunca en producción.

## 1. Preparar staging

1. Sembrar **N comercios** de prueba con datos realistas: 200–500 productos con
   variantes, 1–3 años de pedidos y movimientos de inventario. Usa el
   aprovisionamiento E2E (`scripts/e2e-provision.sh`) como base y repite por comercio.
2. Publicar cada tienda en un host propio (`tN.staging…`).
3. Activar `pg_stat_statements` en la base de staging y reiniciar sus contadores:
   `select pg_stat_statements_reset();`

## 2. Correr la carga

```bash
k6 run -e STORES="t1.staging.example.com,t2.staging.example.com,…" \
       -e VUS=100 -e DURATION=10m loadtest/k6/celda-compartida.js
```

Mezcla por iteración (solo lectura): home 35 %, listado 20 %, PDP 25 %,
búsqueda 13 %, recálculo de carrito 7 %. El script falla si el p95 supera 500 ms o
los errores superan el 1 %.

Repetir subiendo `VUS` (50 → 100 → 200 → 400) y, para cada tamaño de cómputo de la
base, anotar el punto donde el p95 cruza 500 ms o la CPU pasa del 70 %.

## 3. Registrar resultados (AC-1)

| Cómputo de la base | VUS sostenidos | Comercios activos simulados | p95 (ms) | CPU máx. | Conexiones máx. | Comercios soportados (N) |
|---|---|---|---|---|---|---|
| Micro | | | | | | |
| Small | | | | | | |
| Medium | | | | | | |

**Comercios soportados** = comercios activos simulados × (tráfico de la prueba ÷
tráfico real promedio por comercio). Usa el tráfico real de Vercel Analytics
cuando exista; mientras tanto, supón 2.000 visitas/día por comercio.

## 4. Revisar índices (AC-2)

- Estático (en CI): `node scripts/check-tenant-indexes.mjs --strict`. Toda tabla con
  `tenant_id` tiene un índice que empieza por `tenant_id`, salvo las tablas hijas
  justificadas en `scripts/tenant-indexes-baseline.json`.
- Dinámico (tras la carga): revisar las consultas más costosas.

```sql
select calls, round(mean_exec_time::numeric, 1) as ms, rows, left(query, 160) as q
from pg_stat_statements order by total_exec_time desc limit 20;
```

Para cada una, `explain (analyze, buffers)` con un `tenant_id` real: no debe haber
`Seq Scan` en `orders`, `products`, `product_variants`, `stock_movements`,
`order_items` ni `customers`. Si aparece, crear el índice en una migración nueva.

## 5. Umbrales y alertas (AC-3)

| Señal | Aviso | Crítico | Acción |
|---|---|---|---|
| CPU de la base (5 min) | > 70 % | > 85 % | Subir cómputo; si ya es el máximo planeado, abrir celda nueva |
| Disco de la base | > 70 % | > 85 % | Ampliar disco o revisar retención (HU-185) |
| Conexiones / límite del pooler | > 70 % | > 90 % | Revisar fugas; subir tamaño del pooler |
| p95 del storefront | > 500 ms | > 1.000 ms | Revisar consultas (§4) y caché |
| Errores 5xx | > 1 % | > 5 % | Incidente |
| Comercios en la celda / `capacity_limit` | > 80 % | 100 % | Planear celda nueva; al 100 % la consola deja de colocar ahí |

Las alertas se configuran en el panel del proveedor de base de datos y en
Sentry. Cuando exista el tablero de capacidad por celda (HU-437), se mueven allá.

## 6. Costo por comercio (AC-4)

```
costo por comercio = (costo mensual del cómputo de la base + almacenamiento + pooler) ÷ N
```

Registrar el resultado por tamaño de cómputo y usarlo en el modelo de costos de
planes. Fijar `capacity_limit` de la celda en el **80 % de N** para dejar margen a
picos.
