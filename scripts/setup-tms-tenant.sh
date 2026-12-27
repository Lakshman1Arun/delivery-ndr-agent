#!/usr/bin/env bash
# Creates a fresh TMS sandbox tenant and prints the .env snippet.
# Usage:  ./scripts/setup-tms-tenant.sh
set -euo pipefail

BASE="${TMS_BASE_URL:-https://d2fx6o52qv8n2b.cloudfront.net}"

RESP=$(curl -sS --fail -X POST "$BASE/v1/sandbox/tenants" \
  -H 'Content-Type: application/json' \
  -d '{"name":"dellivery-fde-'$RANDOM'"}')

echo "Tenant created. Add this to your .env at the repo root:"
echo ""
echo "TMS_API_KEY=$(echo "$RESP" | python3 -c 'import json,sys; print(json.load(sys.stdin)["api_key"])')"
echo "TMS_BASE_URL=$BASE"
