# 📷 ESP32-CAM Timelapse Firmware

Deep-sleep timelapse camera firmware for the mushroom chamber. On each wake it connects to Wi-Fi, captures a JPEG, uploads it to the Raspberry Pi image bridge, then sleeps for 30 minutes.

---

## Boards

Selected via `platformio.ini` environments:

| Env | Board |
|---|---|
| `esp32cam` | AI-Thinker ESP32-CAM |
| `xiao_esp32s3` | Seeed XIAO ESP32-S3 Sense (`-DCAMERA_MODEL_XIAO_ESP32S3`) |

```bash
pio run -e esp32cam -t upload
pio run -e xiao_esp32s3 -t upload
```

---

## Per-Camera Configuration (`src/main.cpp`)

| Constant | Purpose |
|---|---|
| `WIFI_SSID` / `WIFI_PASS` | Network credentials (set before flashing). |
| `CAM_ID` | Camera identifier (`cam02`, `cam03`, …). |
| `NODE_NAME` | Hosting edge node name. |
| `SOURCE_HINT` | Physical position tag (e.g. `left1pie`). |
| `SLEEP_INTERVAL_US` | Deep-sleep interval (default 30 min). |
| `CAPTURE_OFFSET_MS` | Stagger between cameras (cam02: 20000, cam03: 40000). |
| `MAX_UPLOAD_RETRIES` / `HTTP_TIMEOUT_MS` / `WARMUP_FRAMES` | Upload resilience + sensor warmup. |

The upload target is the Raspberry Pi bridge at `192.168.100.240:8000/upload`.

---

## Flash Helper

`flash.sh` rewrites `CAM_ID`, `SOURCE_HINT`, and `CAPTURE_OFFSET_MS`, then flashes and opens the serial monitor:

```bash
./flash.sh cam02 leftpie 20000
```

> Note: the script uses GNU `sed -i -E`. On macOS use `sed -i '' -E` or run it under Linux (the Pi).

---

## Pipeline

1. Wake (timer or boot) → optional capture offset.
2. Connect Wi-Fi (15 s timeout).
3. Init camera (8 MHz XCLK, JPEG); drain 3 warmup frames.
4. Capture frame → copy to heap → **power down camera before upload**.
5. HTTP POST JPEG with `X-Cam-*` headers, 3 retries.
6. Deep sleep 30 min.

Image sizing: SVGA / quality 10 with PSRAM, else QVGA / quality 12.

---

## Downstream

Uploaded frames are received by [`edge/image-bridge`](../../edge/image-bridge), stored in S3 under `esp-captures/{node}/{cam}/{timestamp}.jpg`, and surfaced in the dashboard via `GET /api/captures` (presigned URLs).
