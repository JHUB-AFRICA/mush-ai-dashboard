#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# --- Helper: Auto-install MediaMTX & cloudflared based on Pi CPU architecture ---
install_binaries() {
  ARCH=$(uname -m)
  echo "Detected architecture: $ARCH"

  if [[ "$ARCH" == "aarch64" || "$ARCH" == "arm64" ]]; then
    MTX_ARCH="arm64v8"
    CF_ARCH="arm64"
  elif [[ "$ARCH" == "armv7l" ]]; then
    MTX_ARCH="armv7"
    CF_ARCH="arm"
  else
    echo "Unsupported architecture: $ARCH"
    exit 1
  fi

  echo "Downloading MediaMTX..."
  MTX_VER="v1.11.3"
  wget -q "https://github.com{MTX_VER}/mediamtx_${MTX_VER}_linux_${MTX_ARCH}.tar.gz" -O mediamtx.tar.gz
  tar -xzf mediamtx.tar.gz mediamtx
  rm -f mediamtx.tar.gz
  chmod +x mediamtx

  echo "Downloading cloudflared..."
  wget -q "https://github.com{CF_ARCH}" -O cloudflared
  chmod +x cloudflared

  echo "Installation complete!"
  exit 0
}

if [[ "${1:-}" == "--install" ]]; then
  install_binaries
fi

# --- 1. Load .env variables ---
if [[ ! -f .env ]]; then
  echo "Error: .env file missing. Copy .env.example to .env first."
  exit 1
fi
set -a
source .env
set +a

# --- 2. Generate runtime mediamtx config with camera credentials ---
RTSP_URL="rtsp://${CAMERA_USER}:${CAMERA_PASS}@${CAMERA_IP}:554/${CAMERA_STREAM_PATH}"
sed "s|__RTSP_SOURCE_URL__|${RTSP_URL}|g" mediamtx.yml > mediamtx.runtime.yml

# Ensure child processes stop when script exits
cleanup() {
  kill $(jobs -p) 2>/dev/null || true
}
trap cleanup EXIT

# --- 3. Start MediaMTX ---
./mediamtx mediamtx.runtime.yml &
sleep 2

# --- 4. Start Cloudflare Quick Tunnel ---
rm -f tunnel.log
./cloudflared tunnel --url http://localhost:8889 > tunnel.log 2>&1 &

echo "Waiting for Cloudflare Quick Tunnel URL..."
for i in {1..30}; do
  if grep -q "trycloudflare.com" tunnel.log; then
    break
  fi
  sleep 1
done

TUNNEL_URL=$(grep -o 'https://[a-zA-Z0-9.-]*\.trycloudflare\.com' tunnel.log | head -n 1)

if [[ -z "$TUNNEL_URL" ]]; then
  echo "Failed to obtain Cloudflare URL. Check tunnel.log."
  exit 1
fi

STREAM_URL="${TUNNEL_URL}/vigi"
echo "Active Stream URL: $STREAM_URL"

# --- 5. Push new Stream URL to Prisma Backend ---
curl -sS -X POST "$BACKEND_API_URL" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${BACKEND_API_SECRET}" \
  -d "{\"streamUrl\": \"${STREAM_URL}\"}" || echo "Warning: Failed to notify backend."

# Keep running until a process exits (systemd will auto-restart on failure)
wait -n

