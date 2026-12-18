import json
import os
import time
import queue
import sqlite3
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
import serial
import requests


def _load_env_upwards() -> None:
    """Load nearest .env (service folder, edge/, or repo root) without overwriting real env vars."""
    here = Path(__file__).resolve()
    for parent in [here.parent, *here.parents]:
        env_file = parent / ".env"
        if env_file.is_file():
            for line in env_file.read_text().splitlines():
                s = line.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
            return


def _normalize_backend_origin(raw: str) -> str:
    url = raw.strip().rstrip("/")
    for suffix in ("/api/stream", "/api"):
        if url.endswith(suffix):
            url = url[: -len(suffix)]
            break
    return url.rstrip("/")


_load_env_upwards()

# ------------------------------------------------------------
# CONFIG (config.json overrides defaults; env vars override both)
# ------------------------------------------------------------
DEFAULTS = {
    "serial_port": "/dev/ttyACM0",      # Uno/Mega = ttyACM0, CH340/FTDI clones = ttyUSB0
    "baud_rate": 115200,                # must match Serial.begin() on the Arduino
    "backend_url": "http://127.0.0.1:5001",
    "device_id": "pie-node-01",
    "poll_interval_seconds": 5,
    "moving_average_window": 5,
    "allow_simulation": False,          # True = fake data if Arduino missing (tagged simulated)
    "send_relay_state": False,          # True = include "relays" in the cloud payload
    "command_poll_enabled": False,      # True = poll backend for relay commands
    "command_poll_seconds": 3,
    "local_db": "telemetry.db",         # SQLite file, stored next to client.py
    "retain_days": 30,                  # uploaded readings older than this are deleted locally
    "backfill_batch": 200,              # readings per catch-up upload
    "backfill_seconds": 30,             # how often to look for readings that never reached the cloud
    "backend_api_secret": "",           # or env BACKEND_API_SECRET / STREAM_API_SECRET
    # Linear calibration per key: value = raw * gain + offset
    # Defaults pass the raw 0-1023 ADC value through. Tune these for your sensors.
    "calibration": {
        "co2":      {"gain": 1.0, "offset": 0.0},
        "moisture": {"gain": 1.0, "offset": 0.0},
        "light":    {"gain": 1.0, "offset": 0.0},
    },
}

config = dict(DEFAULTS)
try:
    with open("config.json", "r") as f:
        config.update(json.load(f))
except FileNotFoundError:
    print("config.json not found, using defaults.")

# Environment variable overrides (shared across edge services & containers)
_env_url = os.environ.get("BACKEND_API_URL") or os.environ.get("BACKEND_URL")
if _env_url:
    config["backend_url"] = _normalize_backend_origin(_env_url)
else:
    config["backend_url"] = _normalize_backend_origin(config["backend_url"])
if "SERIAL_PORT" in os.environ:
    config["serial_port"] = os.environ["SERIAL_PORT"]
if "DEVICE_ID" in os.environ:
    config["device_id"] = os.environ["DEVICE_ID"]
if "ALLOW_SIMULATION" in os.environ:
    config["allow_simulation"] = os.environ["ALLOW_SIMULATION"].lower() in ("true", "1", "yes")

# Arduino JSON key -> cloud key (supports both full lowercase names and uppercase abbreviations)
KEY_MAP = {
    "co2": "co2",
    "moisture": "moisture",
    "light": "light",
    "temperature": "temperature",
    "humidity": "humidity",
    "CO2": "co2",
    "MST": "moisture",
    "LDR": "light",
    "TMP": "temperature",
    "HUM": "humidity",
}

VALID_COMMANDS = {f"R{n}_{s}" for n in range(1, 6) for s in ("ON", "OFF")} | {"RALL_ON", "RALL_OFF"}

data_queue = queue.Queue(maxsize=100)
serial_lock = threading.Lock()
serial_handle = None
simulating = False
relay_state = None


class MovingAverageFilter:
    def __init__(self, window_size):
        self.window_size = window_size
        self.buffer = {"co2": [], "temperature": [], "humidity": [], "moisture": [], "light": []}

    def update_and_get(self, new_readings):
        smoothed = {}
        for key in self.buffer:
            if key in new_readings:
                self.buffer[key].append(new_readings[key])
                if len(self.buffer[key]) > self.window_size:
                    self.buffer[key].pop(0)
                smoothed[key] = round(sum(self.buffer[key]) / len(self.buffer[key]), 2)
        return smoothed


def calibrate(key, value):
    cal = config["calibration"].get(key)
    if not cal:
        return value
    return value * cal.get("gain", 1.0) + cal.get("offset", 0.0)


def open_serial():
    """Open the Arduino port. Retries forever, unless simulation is allowed."""
    while True:
        try:
            ser = serial.Serial(config["serial_port"], config["baud_rate"], timeout=1)
            time.sleep(2)               # Arduino resets when the port opens
            ser.reset_input_buffer()
            print(f"Connected to Arduino on {config['serial_port']} at {config['baud_rate']} baud.")
            return ser
        except Exception as e:
            print(f"Could not open serial port ({e}).")
            if config["allow_simulation"]:
                print("Running in SIMULATION mode (data is tagged simulated).")
                return None
            print("Retrying in 5 seconds...")
            time.sleep(5)


def send_command(cmd):
    """Send a relay command to the Arduino. Example: send_command('R1_ON')."""
    cmd = cmd.strip().upper()
    if cmd not in VALID_COMMANDS:
        print(f"[COMMAND] Ignored invalid command: {cmd}")
        return False
    with serial_lock:
        if serial_handle is None:
            print("[COMMAND] No Arduino connected.")
            return False
        try:
            serial_handle.write((cmd + "\n").encode("utf-8"))   # newline is required
            return True
        except Exception as e:
            print(f"[COMMAND ERROR]: {e}")
            return False


# Reads the Arduino over USB, maps keys, calibrates and smooths the numbers
def serial_producer():
    global serial_handle, simulating, relay_state

    filter_engine = MovingAverageFilter(config["moving_average_window"])

    ser = open_serial()
    if ser is None:
        simulating = True
    else:
        with serial_lock:
            serial_handle = ser

    while True:
        try:
            raw_data = None

            if simulating:
                import random
                raw_data = {
                    "co2": random.randint(400, 600),
                    "temperature": round(random.uniform(22.0, 26.0), 1),
                    "humidity": round(random.uniform(80.0, 90.0), 1),
                    "moisture": round(random.uniform(50.0, 70.0), 1),
                    "light": random.randint(200, 400),
                }
                time.sleep(2)
            else:
                line = ser.readline().decode("utf-8", errors="ignore").strip()

                if not line:
                    continue

                # ACK:/NACK: replies from the Arduino are not telemetry
                if line.startswith("ACK:") or line.startswith("NACK:"):
                    print(f"[ARDUINO] {line}")
                    continue

                # Ignore anything that is not a JSON line (boot noise, partial lines)
                if not line.startswith("{"):
                    continue

                parsed = json.loads(line)

                if "RLY" in parsed:
                    relay_state = parsed["RLY"]
                elif "rly" in parsed:
                    relay_state = parsed["rly"]

                raw_data = {
                    KEY_MAP[k]: calibrate(KEY_MAP[k], v)
                    for k, v in parsed.items()
                    if k in KEY_MAP
                }

            if raw_data:
                smoothed_data = filter_engine.update_and_get(raw_data)
                if data_queue.full():
                    data_queue.get()
                data_queue.put(smoothed_data)
                print(f"[PRODUCER] Smoothed Data Buffered: {smoothed_data}")

        except json.JSONDecodeError:
            continue    # a half-received line; skip it

        except (serial.SerialException, OSError) as err:
            print(f"[PRODUCER] Serial connection lost: {err}")
            with serial_lock:
                serial_handle = None
            try:
                ser.close()
            except Exception:
                pass
            ser = open_serial()
            if ser is None:
                simulating = True
            else:
                with serial_lock:
                    serial_handle = ser

        except Exception as err:
            print(f"[PRODUCER ERROR]: {err}")
            time.sleep(1)


# ------------------------------------------------------------
# Local store-and-forward (SQLite). Every reading is saved on the Pi first.
# Live path: POST it right away. If that fails the reading stays "unsent" and is
# uploaded later, in batches, with its ORIGINAL timestamp.
# ------------------------------------------------------------
FIELDS = ("co2", "temperature", "humidity", "moisture", "light")
_db_file = config["local_db"]
DB_PATH = _db_file if os.path.isabs(_db_file) else os.path.join(os.path.dirname(os.path.abspath(__file__)), _db_file)
db_lock = threading.Lock()
db = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=10)
db.execute("PRAGMA journal_mode=WAL")
db.execute("PRAGMA synchronous=NORMAL")
db.execute("""CREATE TABLE IF NOT EXISTS readings (
    id TEXT PRIMARY KEY, ts TEXT NOT NULL, device TEXT NOT NULL,
    co2 REAL, temperature REAL, humidity REAL, moisture REAL, light REAL,
    sent INTEGER NOT NULL DEFAULT 0)""")
db.execute("CREATE INDEX IF NOT EXISTS readings_unsent ON readings (sent, ts)")
db.commit()
print(f"[LOCAL DB] {DB_PATH}")


def store_reading(reading):
    rid = str(uuid.uuid4())
    ts = datetime.now(timezone.utc).isoformat()
    with db_lock:
        db.execute(
            "INSERT INTO readings (id, ts, device, co2, temperature, humidity, moisture, light) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (rid, ts, config["device_id"], *(reading[k] for k in FIELDS)),
        )
        db.commit()
    return rid


def mark_sent(ids):
    with db_lock:
        db.executemany("UPDATE readings SET sent = 1 WHERE id = ?", [(i,) for i in ids])
        db.commit()


def backfill(secret):
    """Upload readings that never reached the cloud, oldest first, in batches."""
    url = f"{config['backend_url']}/api/telemetry/batch"
    while True:
        with db_lock:
            rows = db.execute(
                "SELECT id, ts, device, co2, temperature, humidity, moisture, light "
                "FROM readings WHERE sent = 0 ORDER BY ts LIMIT ?",
                (config["backfill_batch"],),
            ).fetchall()
        if not rows:
            return
        payload = {
            "readings": [
                {
                    "id": r[0],
                    "timestamp": r[1],
                    "deviceId": r[2],
                    "co2": r[3],
                    "temperature": r[4],
                    "humidity": r[5],
                    "moisture": r[6],
                    "light": r[7],
                }
                for r in rows
            ]
        }
        try:
            res = requests.post(url, json=payload, headers={"Authorization": f"Bearer {secret}"}, timeout=15)
        except Exception as e:
            print(f"[BACKFILL] network error: {e}")
            return
        if res.status_code != 200:
            print(f"[BACKFILL] backend answered {res.status_code}; will retry later")
            return
        mark_sent([r[0] for r in rows])
        print(f"[BACKFILL] uploaded {len(rows)} stored readings")


def prune_old():
    cutoff = (datetime.now(timezone.utc) - timedelta(days=config["retain_days"])).isoformat()
    with db_lock:
        db.execute("DELETE FROM readings WHERE sent = 1 AND ts < ?", (cutoff,))
        db.commit()


# Saves each reading locally, sends it to the backend, and catches up on anything missed
def cloud_consumer():
    url_telemetry = f"{config['backend_url']}/api/telemetry"
    secret = (
        os.environ.get("BACKEND_API_SECRET")
        or os.environ.get("STREAM_API_SECRET")
        or config.get("backend_api_secret")
        or config.get("stream_api_secret", "")
    )
    if not secret:
        print("[BACKFILL] No BACKEND_API_SECRET set: offline readings stay on the Pi until you add it.")
    last_backfill = last_prune = 0.0

    while True:
        if not data_queue.empty():
            reading = data_queue.get()
            while not data_queue.empty():       # only handle the newest reading
                reading = data_queue.get()

            if reading and all(k in reading for k in FIELDS):
                rid = store_reading(reading)
                payload = {"id": rid, "deviceId": config["device_id"], **reading}
                if config["send_relay_state"] and relay_state is not None:
                    payload["relays"] = relay_state
                if simulating:
                    payload["simulated"] = True

                try:
                    res = requests.post(url_telemetry, json=payload, timeout=5)
                    if res.status_code in (200, 201):
                        mark_sent([rid])
                        print("[CONSUMER] Pushed telemetry to cloud.")
                    else:
                        print(f"[CONSUMER] Cloud answered {res.status_code}; reading kept locally.")
                except Exception as e:
                    print(f"[CONSUMER] Offline ({e}); reading kept locally.")
            elif reading:
                print(f"[CONSUMER] Incomplete reading skipped (has {sorted(reading)})")

        now = time.time()
        if secret and now - last_backfill >= config["backfill_seconds"]:
            last_backfill = now
            backfill(secret)
        if now - last_prune >= 3600:
            last_prune = now
            prune_old()

        time.sleep(config["poll_interval_seconds"])


# OPTIONAL: pulls relay commands from the backend and forwards them to the Arduino.
# ASSUMPTION: backend answers GET /api/commands/<deviceId> with {"commands": ["R1_ON", ...]}
# Adjust this to your real API, then set "command_poll_enabled": true.
def command_poller():
    url = f"{config['backend_url']}/api/commands/{config['device_id']}"

    while True:
        try:
            res = requests.get(url, timeout=5)
            if res.status_code == 200:
                for cmd in res.json().get("commands", []):
                    if send_command(cmd):
                        print(f"[COMMAND] Sent {cmd}")
        except Exception as e:
            print(f"[COMMAND POLL ERROR]: {e}")

        time.sleep(config["command_poll_seconds"])


if __name__ == "__main__":
    print("Starting PIE Edge Node Services...")
    threading.Thread(target=serial_producer, daemon=True).start()
    threading.Thread(target=cloud_consumer, daemon=True).start()

    if config["command_poll_enabled"]:
        threading.Thread(target=command_poller, daemon=True).start()

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("Shutting down PIE Edge Node gracefully.")
