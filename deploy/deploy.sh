#!/usr/bin/env bash
# Ship the agent + built web app to a server and (re)start it behind HTTPS.
#   DEPLOY_HOST=opc@1.2.3.4 DEPLOY_KEY=~/.ssh/key ./deploy/deploy.sh
# Optional: CLOSEDBELL_HOST=desk.example.com (defaults to <ip>.sslip.io).
# First run installs Node 22 and Caddy from their official releases (checksums verified; dnf is
# skipped because it runs out of memory on 1 GB machines) and copies the .env files if missing.
set -euo pipefail
: "${DEPLOY_HOST:?set DEPLOY_HOST=user@host}"
KEY=${DEPLOY_KEY:+-i $DEPLOY_KEY}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SSH="ssh $KEY -o BatchMode=yes $DEPLOY_HOST"
IP=${DEPLOY_HOST#*@}
HOST=${CLOSEDBELL_HOST:-${IP//./-}.sslip.io}

(cd "$ROOT" && pnpm --filter @closedbell/web exec vite build)

$SSH 'bash -s' <<'SETUP'
set -e
cd /tmp
if ! command -v node >/dev/null; then
  NV=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o "node-v22[0-9.]*-linux-x64.tar.xz" | head -1)
  curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$NV"
  curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep " $NV\$" | sha256sum -c -
  sudo mkdir -p /usr/local/lib/nodejs && sudo tar -xJf "$NV" -C /usr/local/lib/nodejs
  D=/usr/local/lib/nodejs/${NV%.tar.xz}
  for b in node npm npx corepack; do sudo ln -sf "$D/bin/$b" "/usr/bin/$b"; done
  # SELinux: a binary labelled lib_t can't JIT under systemd (V8 dies with errno 12).
  command -v chcon >/dev/null && sudo chcon -R -t bin_t "$D/bin" || true
fi
if ! command -v caddy >/dev/null; then
  CV=$(curl -fsSL https://api.github.com/repos/caddyserver/caddy/releases/latest | grep -o '"tag_name": *"v[^"]*' | grep -o 'v[0-9.]*')
  F=caddy_${CV#v}_linux_amd64.tar.gz
  curl -fsSLO "https://github.com/caddyserver/caddy/releases/download/$CV/$F"
  curl -fsSL "https://github.com/caddyserver/caddy/releases/download/$CV/caddy_${CV#v}_checksums.txt" | grep " $F\$" | sha512sum -c -
  tar -xzf "$F" caddy && sudo install -m 755 caddy /usr/bin/caddy
  command -v restorecon >/dev/null && sudo restorecon /usr/bin/caddy || true
fi
id caddy >/dev/null 2>&1 || sudo useradd --system --home /var/lib/caddy --shell /usr/sbin/nologin caddy
sudo mkdir -p /etc/caddy /var/lib/caddy /opt/closedbell && sudo chown -R caddy: /var/lib/caddy && sudo chown "$(id -un):" /opt/closedbell
# dnf's hourly metadata refresh needs ~650 MB and freezes a 1 GB machine; refresh by hand instead.
systemctl list-unit-files dnf-makecache.timer >/dev/null 2>&1 && sudo systemctl disable --now dnf-makecache.timer >/dev/null 2>&1 || true
# Prefer dropping cache over swapping process memory; a swapping 1 GB box stops answering SSH.
echo "vm.swappiness=10" | sudo tee /etc/sysctl.d/90-closedbell.conf >/dev/null && sudo sysctl -q -p /etc/sysctl.d/90-closedbell.conf
if systemctl is-active firewalld >/dev/null 2>&1; then sudo firewall-cmd -q --permanent --add-service=http --add-service=https && sudo firewall-cmd -q --reload; fi
SETUP

rsync -az --delete -e "ssh $KEY" \
  --exclude node_modules --exclude .git --exclude '.env' --exclude 'apps/agent/.env' \
  --exclude 'apps/agent/data' --exclude 'apps/web/src' --exclude docs \
  "$ROOT/" "$DEPLOY_HOST:/opt/closedbell/"
for f in .env apps/agent/.env; do
  $SSH "test -f /opt/closedbell/$f" || rsync -az --chmod=F600 -e "ssh $KEY" "$ROOT/$f" "$DEPLOY_HOST:/opt/closedbell/$f"
done

$SSH "cd /opt/closedbell && sudo corepack enable && COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --filter '@closedbell/agent...' --frozen-lockfile --config.confirmModulesPurge=false
      sudo cp deploy/closedbell.service /etc/systemd/system/
      sed 's/__HOST__/$HOST/' deploy/caddy.service | sudo tee /etc/systemd/system/caddy.service >/dev/null
      sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
      sudo systemctl daemon-reload && sudo systemctl enable --now closedbell caddy && sudo systemctl restart closedbell && sudo systemctl reload-or-restart caddy
      for i in \$(seq 1 30); do sleep 4; curl -sf localhost:8787/api/health >/dev/null && break; done
      curl -sf localhost:8787/api/health >/dev/null && echo 'Live at https://$HOST'"
