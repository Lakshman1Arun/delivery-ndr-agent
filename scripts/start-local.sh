#!/usr/bin/env bash
# One local launcher for EndeavourOS and other Docker Compose hosts.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ ! -e .env ]]; then
  cp .env.example .env
fi
if ! grep -Eq '^OPS_API_KEY=.{32,}$' .env; then
  if grep -Eq '^OPS_API_KEY=.+$' .env; then
    echo 'Set OPS_API_KEY to at least 32 characters in .env.' >&2
    exit 1
  fi
  key=$(openssl rand -hex 32)
  if grep -q '^OPS_API_KEY=$' .env; then
    sed -i "s/^OPS_API_KEY=$/OPS_API_KEY=$key/" .env
  else
    echo -e "\nOPS_API_KEY=$key" >> .env
  fi
fi
if ! grep -Eq '^TMS_API_KEY=.+$' .env; then
  echo 'Add TMS_API_KEY to .env and run this command again. Run bash scripts/setup-tms-tenant.sh to create a sandbox key.'
  exit 1
fi
docker compose up --build -d --wait --wait-timeout 150
echo 'Open http://localhost:3000/ops and enter the OPS_API_KEY value from .env.'
echo 'For the guided example, open http://localhost:3000/demo.'
