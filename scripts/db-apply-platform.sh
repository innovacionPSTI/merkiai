#!/usr/bin/env bash
# =============================================================================
# db-apply-platform.sh — Aplica el schema de la BD de PLATAFORMA (console).
# Delegado al runner `scripts/migrate.mjs` (HU-363 · F1): platform/*.sql en
# orden, solo lo pendiente, registrado en `public.schema_migrations`.
#
# Uso:
#   PLATFORM_DATABASE_URL=postgres://... scripts/db-apply-platform.sh
# =============================================================================
set -euo pipefail

: "${PLATFORM_DATABASE_URL:?Define PLATFORM_DATABASE_URL (postgres://... de la BD de plataforma)}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

node "$ROOT/scripts/migrate.mjs" --plane platform --apply
echo "✓ Schema de plataforma aplicado."
