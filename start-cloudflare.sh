#!/usr/bin/env bash
# Runs the license server on this machine and publishes it over HTTPS with Cloudflare Tunnel.
# Usage (first time):  ADMIN_PASSWORD='a-strong-password' bash start-cloudflare.sh
# Needs: Node.js 18+ and cloudflared (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
set -euo pipefail
cd "$(dirname "$0")"

export HOST=127.0.0.1          # not reachable directly from the internet; only through the tunnel
export PORT="${PORT:-3000}"
export TRUST_PROXY=1           # the tunnel sets X-Forwarded-For, so the real client IP is used for rate limits
export DATA_DIR="${DATA_DIR:-$PWD/data}"   # keep this folder backed up: it holds all keys

command -v node >/dev/null || { echo "Node.js is not installed."; exit 1; }
command -v cloudflared >/dev/null || { echo "cloudflared is not installed."; exit 1; }
if [ ! -f "$DATA_DIR/licenses.json" ] && [ -z "${ADMIN_PASSWORD:-}" ]; then
  echo "First run: set ADMIN_PASSWORD (8+ characters), e.g. ADMIN_PASSWORD='...' bash start-cloudflare.sh"; exit 1
fi

node server.js &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
sleep 1

echo "Starting Cloudflare Tunnel (uses ~/.cloudflared/config.yml)..."
cloudflared tunnel run nisu-license
