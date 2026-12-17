# VideoTunnel — On-Demand TP-Link VIGI Camera Streamer

Exposes a local TP-Link VIGI RTSP camera stream to the internet via **MediaMTX** (WebRTC) and **Cloudflare Quick Tunnels** (`trycloudflare.com`), automatically pushing the active stream URL to the `mush-ai-dashboard` Prisma backend.

- **Zero Cost / Zero Signup:** Uses Cloudflare Quick Tunnels (`cloudflared`).
- **Data-Saving (`sourceOnDemand`):** Pulls 0 KB/s from the camera until a user actually opens the video stream in the dashboard.
- **Auto-Healing:** Runs as a `systemd` service on the Raspberry Pi and automatically restarts + updates Prisma if the Mini Wi-Fi drops.

---

## 1. Camera Prerequisite (Do This Once)
Browsers cannot decode proprietary `H.264+` or `H.265+` smart codecs.
1. Open the **TP-Link VIGI** app or camera web UI (`http://<CAMERA_IP>`).
2. Go to **Settings → Camera → Video**.
3. Set **Video Encoding** to **H.264** and turn **Smart Coding OFF**.
4. Note your camera's local IP address and RTSP credentials (`admin` / password).

---

## 2. Deploying to the Raspberry Pi Later
Once you copy the `edge/video-tunnel` folder onto your Raspberry Pi (e.g., to `~/VideoTunnel`):

```bash
cd ~/VideoTunnel

# 1. Create your local environment file and fill in your credentials
cp .env.example .env
nano .env

# 2. Run the setup/install helper (downloads MediaMTX & cloudflared)
chmod +x start-stream.sh
./start-stream.sh --install

# 3. Test manually first (Ctrl+C to stop once you see the URL posted)
./start-stream.sh
```

---

## 3. Enable Auto-Start on Boot (`systemd`)
To make the tunnel start automatically whenever the Pi boots or recovers from a power cut:

```bash
# Update paths in vigi-tunnel.service if your username is not 'pi'
sudo cp vigi-tunnel.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable vigi-tunnel
sudo systemctl start vigi-tunnel

# Check live logs
journalctl -u vigi-tunnel -f
```

---

## 4. Embedding in `mush-ai-dashboard`

`start-stream.sh` POSTs `{ "streamUrl": "https://….trycloudflare.com/vigi" }`
(with `Authorization: Bearer $BACKEND_API_SECRET`) to `$BACKEND_API_URL` —
set that URL to your deployed API's `/api/stream` endpoint
(e.g. `https://ce9wvhakoaezqngxez6qx1b3.fra.prisma.build/api/stream`) and set
the same `BACKEND_API_SECRET` on the API service. The API stores the latest
URL in its database (`StreamState` table); the dashboard's Cameras page
reads `GET /api/stream` (polled every 30s) and embeds it only when a URL is
present:

```html
<iframe
  class="w-full h-[480px] rounded-lg border-0"
  [src]="safeStreamUrl"
  title="Live VIGI camera stream"
  allow="autoplay; fullscreen; picture-in-picture"
  allowfullscreen
></iframe>
```

Restart this service (or wait for its next auto-restart) after deploying the
`/api/stream` endpoint so the current tunnel URL gets pushed.
