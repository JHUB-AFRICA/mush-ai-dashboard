# 🥧 PIE Edge Node — Raspberry Pi Services

The Raspberry Pi (`pie`) edge node hosts three independent, systemd-managed services that bridge physical hardware to the cloud.

| Folder | Service | Purpose |
|---|---|---|
| [`telemetry-upload`](./telemetry-upload) | `mush-ai-pie` | Reads Arduino USB serial, applies moving-average smoothing + calibration, posts telemetry to the API every 5 s. |
| [`image-bridge`](./image-bridge) | `mush-ai-http-bridge` | HTTP endpoint (`:8000`) that receives JPEGs from ESP32-CAMs and uploads them to S3 via a bounded ring buffer. |
| [`video-tunnel`](./video-tunnel) | `vigi-tunnel` | MediaMTX WebRTC relay + Cloudflare Quick Tunnel exposing a TP-Link VIGI RTSP camera on demand. |

---

## Data Flow

```
Arduino ──serial──► telemetry-upload ──POST /api/telemetry──► apps/api
ESP32-CAM ──HTTP──► image-bridge ──upload──► S3 ──presign──► apps/api ──► apps/web
VIGI camera ──RTSP──► video-tunnel ──WebRTC──► browser (via Cloudflare tunnel)
```

---

## Layout

```
edge/
├── telemetry-upload/     # client.py, config.json, requirements.txt
├── image-bridge/         # stream_upload.py
└── video-tunnel/         # start-stream.sh, mediamtx.yml, systemd unit
```

Each subfolder has its own `README.md` with hardware prerequisites and `systemd` install steps. Python dependencies are installed per-service in a local `.venv` (never committed).
