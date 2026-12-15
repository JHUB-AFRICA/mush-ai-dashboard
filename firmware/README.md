# 🔌 Firmware

Embedded C++ firmware built with [PlatformIO](https://platformio.org/).

| Folder | Board | Role |
|---|---|---|
| [`arduino-controller`](./arduino-controller) | Arduino Uno (ATmega328P) | Samples LDR/CO₂/moisture + AHT20 temp/humidity, drives 5 relays, LCD, IR remote, HC-06 Bluetooth, streams JSON over USB serial. |
| [`esp32-camera`](./esp32-camera) | ESP32-CAM / Seeed XIAO ESP32-S3 | Deep-sleep timelapse camera; captures JPEG and uploads to the edge image bridge. |

---

## Build & Flash

Each project is self-contained with its own `platformio.ini`:

```bash
cd firmware/arduino-controller
pio run                 # build
pio run --target upload # flash
pio device monitor -b 115200

cd ../esp32-camera
pio run
# or use the config helper:
./flash.sh cam02 leftpie 20000
```

`.pio/` build caches are ignored per-project.
