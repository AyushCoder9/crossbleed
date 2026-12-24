#!/bin/sh
# Starts the built cloud app on the database Crossbleed hands over, signed in as the restricted user.
export APP_DATABASE_URL=$(printf %s "$DATABASE_URL" | sed -E 's#://[^@]*@#://crossbleed_app:crossbleed-check-password@#')
# made-up values that exist only for this check
export BETTER_AUTH_SECRET=crossbleed-check-only-secret-0001 RUN_TOKEN_SECRET=crossbleed-check-only-secret-0002 SITE_URL="http://localhost:${PORT:-4620}"
export EVIDENCE_SEED=0202020202020202020202020202020202020202020202020202020202020202
exec node_modules/.bin/next start --port "${PORT:-4620}" --hostname localhost
