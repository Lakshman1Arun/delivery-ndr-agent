#!/bin/sh
set -e

echo ">> Applying database migrations..."
npx prisma migrate deploy

echo ">> Seeding brand configuration..."
node prisma/seed.js

echo ">> Starting API..."
exec node dist/src/main.js
