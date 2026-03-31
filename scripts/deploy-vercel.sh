#!/usr/bin/env bash
# Deploy this monorepo to Vercel from the repository root.
#
# Usage:
#   ./scripts/deploy-vercel.sh          # preview deployment
#   ./scripts/deploy-vercel.sh prod     # production deployment
#
# Prerequisites:
#   - vercel CLI: npm i -g vercel
#   - One-time: vercel login
#   Or set VERCEL_TOKEN (https://vercel.com/account/tokens) for CI/non-interactive.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ "${1:-}" == "prod" ]]; then
  exec vercel --prod --yes
else
  exec vercel --yes
fi
