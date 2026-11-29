#!/usr/bin/env bash
# =============================================================================
# db-apply.sh — Aplica el schema del PLANO DE TIENDA a una base Postgres.
# Delegado al runner `scripts/migrate.mjs` (HU-363 · F1): aplica SOLO lo
# pendiente y lo registra en `public.schema_migrations`. Orden: baseline →
# upgrade consolidado → migraciones e17 (ordenadas) → seeds (opcional).
#
# Uso:
#   DATABASE_URL=postgres://... scripts/db-apply.sh [--no-seeds]
#
# En PRODUCCIÓN usar SIEMPRE `--no-seeds` (los seeds base son de demo; la config
# por tenant la crea la consola). Mejor aún: el workflow "Migraciones" (migrate.yml).
# =============================================================================
set -euo pipefail

: "${DATABASE_URL:?Define DATABASE_URL (postgres://...)}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

SEEDS_FLAG="--seeds"
[[ "${1:-}" == "--no-seeds" ]] && SEEDS_FLAG=""

node "$ROOT/scripts/migrate.mjs" --plane store --apply $SEEDS_FLAG
echo "✓ Schema del plano de tienda aplicado."
