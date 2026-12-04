#!/usr/bin/env bash
# Ship the agent + built web app to a server and (re)start it.
#   DEPLOY_HOST=opc@1.2.3.4 DEPLOY_KEY=~/.ssh/key ./deploy/deploy.sh
# First run also copies the .env files (secrets) if they are not on the server yet.
set -euo pipefail
: "${DEPLOY_HOST:?set DEPLOY_HOST=user@host}"
KEY=${DEPLOY_KEY:+-i $DEPLOY_KEY}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SSH="ssh $KEY -o BatchMode=yes $DEPLOY_HOST"

(cd "$ROOT" && pnpm --filter @closedbell/web exec vite build)
$SSH 'sudo mkdir -p /opt/closedbell && sudo chown $(id -un): /opt/closedbell'
rsync -az --delete -e "ssh $KEY" \
  --exclude node_modules --exclude .git --exclude '.env' --exclude 'apps/agent/.env' \
  --exclude 'apps/agent/data' --exclude 'apps/web/src' --exclude docs \
  "$ROOT/" "$DEPLOY_HOST:/opt/closedbell/"
$SSH 'cd /opt/closedbell && corepack enable >/dev/null 2>&1 || sudo corepack enable
      pnpm install --filter @closedbell/agent --frozen-lockfile --config.confirmModulesPurge=false
      sudo cp deploy/closedbell.service /etc/systemd/system/ && sudo systemctl daemon-reload
      sudo systemctl enable --now closedbell && sudo systemctl restart closedbell && sleep 4 && curl -sf localhost:8787/api/health'
