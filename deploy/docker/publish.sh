#!/usr/bin/env bash
# Point the Vercel site at the desk's current tunnel URL. A Cloudflare quick tunnel gets a new random URL
# whenever its container restarts; this redeploys only when the URL changed and the desk answers on it.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
STATE="$ROOT/.vercel-deploy/.desk-url"
URL=$(docker compose logs tunnel 2>/dev/null | grep -oE "https://[a-z0-9-]+\.trycloudflare\.com" | tail -1 || true)
[ -n "$URL" ] || { echo "no tunnel URL yet"; exit 0; }
[ "$(cat "$STATE" 2>/dev/null)" = "$URL" ] && { echo "unchanged: $URL"; exit 0; }
curl -fsS -m 20 "$URL/api/health" >/dev/null || { echo "desk not answering on $URL yet"; exit 0; }
DESK_URL="$URL" ./deploy/deploy-vercel.sh
mkdir -p "$(dirname "$STATE")" && echo "$URL" > "$STATE"
echo "site now uses $URL"
