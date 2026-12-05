#!/usr/bin/env bash
# Run ClosedBell on a machine where you have no sudo (a Raspberry Pi, a home server): everything lives
# in the login user's home, runs as systemd user services that start at boot, and is published over
# HTTPS with Tailscale Funnel in userspace mode (no root, no router changes).
#   DEPLOY_HOST=ubuntu@192.168.68.103 DEPLOY_KEY=~/Downloads/pikey ./deploy/deploy-rootless.sh
# First run: open the Tailscale login link it prints, then run it again to turn on Funnel.
set -euo pipefail
: "${DEPLOY_HOST:?set DEPLOY_HOST=user@host}"
KEY=${DEPLOY_KEY:+-i $DEPLOY_KEY -o IdentitiesOnly=yes}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SSH="ssh $KEY -o BatchMode=yes $DEPLOY_HOST"

(cd "$ROOT" && pnpm --filter @closedbell/web exec vite build)

$SSH 'bash -s' <<'SETUP'
set -e
case $(uname -m) in aarch64|arm64) NA=arm64; TA=arm64 ;; x86_64) NA=x64; TA=amd64 ;; *) echo "unsupported $(uname -m)"; exit 1 ;; esac
mkdir -p ~/.local/bin ~/.local/lib ~/.local/share/tailscale ~/.config/systemd/user ~/closedbell
cd /tmp
if [ ! -x ~/.local/bin/node ]; then
  NV=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o "node-v22[0-9.]*-linux-$NA.tar.xz" | head -1)
  curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$NV"
  curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep " $NV\$" | sha256sum -c -
  tar -xJf "$NV" -C ~/.local/lib
  for b in node npm npx corepack; do ln -sf ~/.local/lib/${NV%.tar.xz}/bin/$b ~/.local/bin/$b; done
fi
if [ ! -x ~/.local/bin/tailscaled ]; then
  TV=$(curl -fsSL "https://pkgs.tailscale.com/stable/?mode=json" | grep -o "\"$TA\": *\"tailscale_[^\"]*\.tgz\"" | head -1 | grep -o "tailscale_[^\"]*\.tgz")
  curl -fsSLO "https://pkgs.tailscale.com/stable/$TV"
  echo "$(curl -fsSL "https://pkgs.tailscale.com/stable/$TV.sha256")  $TV" | sha256sum -c -
  tar -xzf "$TV" && install -m 755 "${TV%.tgz}/tailscale" "${TV%.tgz}/tailscaled" ~/.local/bin/
fi
# Start user services at boot without a login session (allowed for your own user without sudo).
loginctl enable-linger "$(id -un)"
SETUP

rsync -az --delete -e "ssh $KEY" \
  --exclude node_modules --exclude .git --exclude '.env' --exclude 'apps/agent/.env' \
  --exclude 'apps/agent/data' --exclude 'apps/web/src' --exclude docs \
  "$ROOT/" "$DEPLOY_HOST:closedbell/"
for f in .env apps/agent/.env; do
  $SSH "test -f closedbell/$f" || rsync -az --chmod=F600 -e "ssh $KEY" "$ROOT/$f" "$DEPLOY_HOST:closedbell/$f"
done

$SSH 'bash -s' <<'START'
set -e
export PATH=$HOME/.local/bin:$PATH
cd ~/closedbell
corepack enable --install-directory ~/.local/bin >/dev/null
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --filter '@closedbell/agent...' --frozen-lockfile --config.confirmModulesPurge=false >/dev/null
TS="$HOME/.local/share/tailscale"
cat > ~/.config/systemd/user/tailscaled.service <<EOF
[Unit]
Description=Tailscale (userspace networking, no root)
[Service]
ExecStart=%h/.local/bin/tailscaled --tun=userspace-networking --statedir=$TS --socket=$TS/tailscaled.sock
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
EOF
sed -e "s#^User=.*##" -e "s#/opt/closedbell#%h/closedbell#g" -e "s#/usr/bin/node#%h/.local/bin/node#" \
    -e "s#^WantedBy=.*#WantedBy=default.target#" -e "s#^After=.*#After=network-online.target#" \
    -e "/^NoNewPrivileges/d" -e "/^ProtectSystem/d" -e "/^PrivateTmp/d" \
    deploy/closedbell.service > ~/.config/systemd/user/closedbell.service
systemctl --user daemon-reload
systemctl --user enable --now tailscaled closedbell >/dev/null 2>&1
systemctl --user restart closedbell
for i in $(seq 1 40); do sleep 3; curl -sf localhost:8787/api/health >/dev/null && break; done
curl -sf localhost:8787/api/health >/dev/null && echo "desk: running on $(hostname):8787" || { echo "desk: not answering"; journalctl --user -u closedbell -n 20 --no-pager; exit 1; }
T="tailscale --socket=$TS/tailscaled.sock"
if ! $T status >/dev/null 2>&1; then
  echo "Tailscale: log in once with the link below, then run this script again to turn on Funnel."
  timeout 20 $T up --timeout=15s 2>&1 | grep -o "https://login.tailscale.com/[^ ]*" | head -1 || true
  exit 0
fi
# Port 443 only; other services on this machine may own other Funnel ports. Retry if one is
# changing the serve config at the same moment (etag mismatch).
for i in 1 2 3; do $T funnel --bg --https=443 http://127.0.0.1:8787 >/dev/null 2>&1 && break; sleep 3; done
$T funnel status | grep -q "127.0.0.1:8787" || { echo "Funnel not set; run: tailscale funnel --bg --https=443 http://127.0.0.1:8787"; exit 1; }
echo "public: https://$($T status --json | grep -o '"DNSName": *"[^"]*' | head -1 | grep -o '[^"]*$' | sed 's/\.$//')"
START
