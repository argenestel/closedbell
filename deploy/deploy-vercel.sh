#!/usr/bin/env bash
# Publish the web app on Vercel. The desk agent keeps running on its own host (it has a 30-second risk
# loop, hourly HCS publishing and file-based books, which serverless functions can't hold); Vercel
# forwards /api, /.well-known and /llms.txt to it, so the site and the API share one origin.
#   DESK_URL=https://closedbell.tail1be00b.ts.net ./deploy/deploy-vercel.sh
# Optional: VERCEL_PROJECT (default closedbell), VERCEL_SCOPE (team slug).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DESK_URL=${DESK_URL:-https://closedbell.tail1be00b.ts.net}
DESK_URL=${DESK_URL%/}
PROJECT=${VERCEL_PROJECT:-closedbell}
OUT="$ROOT/.vercel-deploy"
SCOPE=${VERCEL_SCOPE:+--scope $VERCEL_SCOPE}

(cd "$ROOT" && pnpm --filter @closedbell/web exec vite build)

mkdir -p "$OUT"
rsync -a --delete --exclude .vercel --exclude .vercelignore "$ROOT/apps/web/dist/" "$OUT/"
cat > "$OUT/vercel.json" <<EOF
{
  "\$schema": "https://openapi.vercel.sh/vercel.json",
  "cleanUrls": false,
  "rewrites": [
    { "source": "/api/:path*", "destination": "$DESK_URL/api/:path*" },
    { "source": "/.well-known/:path*", "destination": "$DESK_URL/.well-known/:path*" },
    { "source": "/llms.txt", "destination": "$DESK_URL/llms.txt" },
    { "source": "/(.*)", "destination": "/index.html" }
  ],
  "headers": [
    { "source": "/assets/(.*)", "headers": [{ "key": "cache-control", "value": "public, max-age=31536000, immutable" }] },
    { "source": "/index.html", "headers": [{ "key": "cache-control", "value": "no-cache" }] }
  ]
}
EOF

cd "$OUT"
[ -f .vercel/project.json ] || vercel link --yes --project "$PROJECT" $SCOPE >/dev/null
# vercel link writes a .env.local with a Vercel OIDC token; never upload it.
rm -f .env.local .env
printf ".env*\n" > .vercelignore
vercel deploy --prod --yes $SCOPE 2>&1 | grep -oE "https://[a-z0-9.-]+\.vercel\.app" | sort -u | sed 's/^/deployed: /'

