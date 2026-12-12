import os
import tempfile
import threading
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from camera_manager import (CommandState, FrameHub, Recorder, Registry, RECORD_SECONDS,
                            auto_snap_loop, build_mp4)


# ---------- 1. Config ----------
def load_env_upwards() -> None:
    for root in [Path(__file__).resolve().parent, Path.cwd()]:
        for candidate in [root, *root.parents]:
            p = candidate / ".env"
            if p.is_file():
                for line in p.read_text().splitlines():
                    s = line.strip()
                    if not s or s.startswith("#"):
                        continue
                    if "=" in s:
                        k, v = s.split("=", 1)
                    elif ":" in s:
                        k, v = s.split(":", 1)
                    else:
                        continue
                    k = k.strip()
                    v = v.strip().strip('"').strip("'")
                    if k:
                        os.environ.setdefault(k, v)
                return


load_env_upwards()

HOST = os.environ.get("HTTP_HOST", "0.0.0.0")
PORT = int(os.environ.get("HTTP_PORT", 8000))
RING_CAPACITY = int(os.environ.get("RING_BUFFER_SIZE", 64))
MAX_IMAGE_BYTES = int(os.environ.get("MAX_IMAGE_BYTES", 2 * 1024 * 1024))
DROP_OLDEST_ON_FULL = os.environ.get("DROP_OLDEST_ON_FULL", "true").lower() == "true"
S3_PREFIX = os.environ.get("S3_PREFIX", "esp-captures").strip("/")
MAX_RETRIES = int(os.environ.get("S3_MAX_RETRIES", 3))
DEFAULT_NODE = os.environ.get("NODE_NAME", os.uname().nodename)
LOCAL_TZ = ZoneInfo(os.environ.get("LOCAL_TZ", "Africa/Nairobi"))
DRY_RUN = os.environ.get("DRY_RUN", "").lower() in ("1", "true")  # test without S3

if DRY_RUN:
    s3, BUCKET = None, "dry-run"
else:
    s3 = boto3.client(
        "s3",
        endpoint_url=os.environ["S3_ENDPOINT"],
        aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
        region_name=os.environ.get("S3_REGION", "auto"),
    )
    BUCKET = os.environ["S3_BUCKET"]

TMP_DIR = Path(os.environ.get("TMP_UPLOAD_DIR", "./tmp_uploads"))
TMP_DIR.mkdir(parents=True, exist_ok=True)

commands = Registry(CommandState)   # one order-queue per camera
hubs = Registry(FrameHub)           # one live-frame holder per camera


recorders = Registry(Recorder)       # one video recorder per camera


def qnode(path):
    q = parse_qs(urlparse(path).query)
    raw = q.get("node", [DEFAULT_NODE])[0]
    return "".join(c if c.isalnum() or c in "-_:" else "_" for c in raw)[:64] or "node"


def finish_clip(cam, node, frames, seconds):
    commands.get(cam).push("stop")            # clip complete -> camera can stop streaming
    print(f"[VIDEO] {cam}: {len(frames)} frames in {seconds:.1f}s, building clip...")
    mp4 = build_mp4(frames, seconds)
    if mp4 is None:
        return
    if DRY_RUN:
        (TMP_DIR / "last_clip.mp4").write_bytes(mp4)
        print(f"[VIDEO] DRY_RUN: saved {TMP_DIR / 'last_clip.mp4'} ({len(mp4)} bytes)")
    ring.put({"bytes": mp4, "meta": {
        "id": uuid.uuid4().hex, "cam_id": cam, "mac": "unknown_mac", "node": node,
        "source_hint": "record", "mode": "video", "ext": "mp4", "content_type": "video/mp4",
        "capture_ts": "none", "client_ip": "pi",
        "received_at_utc": datetime.fromtimestamp(time.time() - seconds, timezone.utc)}})


def qcam(path):
    q = parse_qs(urlparse(path).query)
    raw = q.get("cam", ["cam"])[0]
    return "".join(c if c.isalnum() or c in "-_:" else "_" for c in raw)[:64] or "cam"


def cams_summary():
    return ",".join(f"{c}|{'recording' if recorders.get(c).state() != 'idle' else s.mode()}|{s.camera_age()}"
                    for c, s in commands.items())


# ---------- 2. Ring buffer ----------
class ImageRingBuffer:
    def __init__(self, capacity, drop_oldest=True):
        self.capacity = capacity
        self.drop_oldest = drop_oldest
        self._buf = deque()
        self._lock = threading.Lock()
        self._not_empty = threading.Condition(self._lock)
        self._stop = False
        self.total_enqueued = self.total_dropped = 0
        self.total_uploaded = self.total_failed = 0

    def put(self, item):
        with self._not_empty:
            if len(self._buf) >= self.capacity:
                self.total_dropped += 1
                if not self.drop_oldest:
                    return False
                self._buf.popleft()
            self._buf.append(item)
            self.total_enqueued += 1
            self._not_empty.notify()
            return True

    def get(self, timeout=1.0):
        with self._not_empty:
            while not self._buf and not self._stop:
                self._not_empty.wait(timeout=timeout)
            return self._buf.popleft() if self._buf else None

    def stop(self):
        with self._not_empty:
            self._stop = True
            self._not_empty.notify_all()

    def is_stopped(self):
        with self._lock:
            return self._stop

    def stats(self):
        with self._lock:
            return {"buffered": len(self._buf), "capacity": self.capacity,
                    "enqueued": self.total_enqueued, "dropped": self.total_dropped,
                    "uploaded": self.total_uploaded, "failed": self.total_failed}

    def record_upload(self, ok):
        with self._lock:
            if ok:
                self.total_uploaded += 1
            else:
                self.total_failed += 1


ring = ImageRingBuffer(RING_CAPACITY, DROP_OLDEST_ON_FULL)


# ---------- 3. Sorting rules ----------
def sanitize_tag(value, fallback="unknown"):
    cleaned = "".join(c if c.isalnum() or c in ("-", "_", ":") else "_" for c in (value or "").strip())
    return cleaned[:64] or fallback


def pick_mode(hint, origin):
    """boot = power-on test, manual = button press, auto = timer."""
    if hint == "boottest":
        return "boot"
    if hint == "on_demand":
        return origin          # "manual" or "auto", decided by the Pi
    return "auto"              # the ESP32's own timer


def make_key(meta):
    local = meta["received_at_utc"].astimezone(LOCAL_TZ)
    return (f"{S3_PREFIX}/{local:%Y-%m-%d}/{meta['node']}/{meta['cam_id']}/"
            f"{meta['mode']}/{local:%H-%M-%S}_{meta['id'][:8]}.{meta.get('ext', 'jpg')}")


# ---------- 4. Uploader worker ----------
def consumer_loop():
    print("[CONSUMER] Started.")
    while True:
        item = ring.get(timeout=1.0)
        if item is None:
            if ring.is_stopped():
                break
            continue

        meta, data = item["meta"], item["bytes"]
        s3_key = make_key(meta)

        if DRY_RUN:
            print(f"[DRY] would upload {len(data)} bytes -> {s3_key}")
            ring.record_upload(True)
            continue

        s3_metadata = {
            "cam-id": meta["cam_id"], "mac": meta["mac"], "node": meta["node"],
            "mode": meta["mode"], "source-hint": meta["source_hint"],
            "client-ip": meta["client_ip"], "capture-ts": meta["capture_ts"],
            "received-utc": meta["received_at_utc"].isoformat(),
            "byte-size": str(len(data)),
        }
        tmp_path, uploaded = None, False
        try:
            with tempfile.NamedTemporaryFile(dir=TMP_DIR, suffix="." + meta.get("ext", "jpg"), delete=False) as tf:
                tf.write(data)
                tmp_path = Path(tf.name)
            for attempt in range(1, MAX_RETRIES + 1):
                try:
                    s3.upload_file(str(tmp_path), BUCKET, s3_key,
                                   ExtraArgs={"ContentType": meta.get("content_type", "image/jpeg"), "Metadata": s3_metadata})
                    uploaded = True
                    ring.record_upload(True)
                    print(f"[OK] {meta['mode']} {meta['cam_id']} -> {s3_key}")
                    break
                except (BotoCoreError, ClientError, Exception) as exc:
                    print(f"[WARN] Attempt {attempt}/{MAX_RETRIES} failed for {s3_key}: {exc}")
                    if attempt < MAX_RETRIES:
                        time.sleep(min(2 ** attempt, 8))
            if not uploaded:
                ring.record_upload(False)
                print(f"[ERR] Gave up on {s3_key}")
        finally:
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)
    print("[CONSUMER] Stopped.")


# ---------- 5. HTTP server ----------
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _text(self, code, text):
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def _read_jpeg(self):
        try:
            n = int(self.headers.get("Content-Length"))
        except (TypeError, ValueError):
            self._text(411, "Content-Length required\n")
            return None
        if n <= 0 or n > MAX_IMAGE_BYTES:
            self._text(413, f"Payload size must be 1..{MAX_IMAGE_BYTES} bytes\n")
            return None
        body = self.rfile.read(n)
        if len(body) != n or body[:2] != b"\xff\xd8":
            self._text(400, "Expected JPEG image bytes\n")
            return None
        return body

    def do_GET(self):
        path = urlparse(self.path).path
        if self.headers.get("Cf-Connecting-Ip") and path not in ("/live.mjpg", "/snapshot.jpg"):
            self._text(403, "forbidden\n")
            return
        if path == "/health":
            st = ring.stats()
            self._text(200, (
                f"status=ok node={DEFAULT_NODE} buffered={st['buffered']}/{st['capacity']} "
                f"enqueued={st['enqueued']} uploaded={st['uploaded']} dropped={st['dropped']} "
                f"failed={st['failed']} cams={cams_summary()}\n"))
        elif path == "/command":
            self._text(200, commands.get(qcam(self.path)).next_for_camera() + "\n")
        elif path == "/snapshot.jpg":
            frame = hubs.get(qcam(self.path)).latest()
            if frame is None:
                self._text(404, "no frame yet\n")
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(frame)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(frame)
        elif path == "/live.mjpg":
            self._serve_mjpeg(hubs.get(qcam(self.path)))
        else:
            self._text(404, "not found\n")

    def do_POST(self):
        parsed = urlparse(self.path)
        if self.headers.get("Cf-Connecting-Ip"):
            self._text(403, "forbidden\n")
            return
        if parsed.path == "/upload":
            self._handle_upload(parsed)
        elif parsed.path == "/stream":
            body = self._read_jpeg()
            if body is not None:
                cam = qcam(self.path)
                hubs.get(cam).put(body)
                done = recorders.get(cam).add(body)
                if done:
                    threading.Thread(target=finish_clip, args=(cam, qnode(self.path), *done),
                                     daemon=True).start()
                self._text(200, "ok\n")
        elif parsed.path == "/control":
            action = parse_qs(parsed.query).get("action", [""])[0]
            cam = qcam(self.path)
            if action == "record":
                if recorders.get(cam).request(RECORD_SECONDS):
                    commands.get(cam).push("stream")
                    self._text(200, f"ok cam={cam} recording {RECORD_SECONDS}s\n")
                else:
                    self._text(409, "already recording\n")
                return
            if commands.get(cam).push(action):
                self._text(200, f"ok cam={cam} mode={commands.get(cam).mode()}\n")
            else:
                self._text(400, "action must be snap|stream|stop\n")
        else:
            self._text(404, "not found\n")

    def _handle_upload(self, parsed):
        body = self._read_jpeg()
        if body is None:
            return
        query = parse_qs(parsed.query)

        def pick(q, h, default=""):
            return query[q][0] if query.get(q) else self.headers.get(h, default)

        cam_id = sanitize_tag(pick("cam", "X-Cam-Id", "unknown_cam"))
        node = sanitize_tag(pick("node", "X-Node-Name", DEFAULT_NODE))
        hint = sanitize_tag(pick("pos", "X-Source-Hint", node))
        item = {"bytes": body, "meta": {
            "id": uuid.uuid4().hex,
            "cam_id": cam_id,
            "mac": sanitize_tag(pick("mac", "X-Cam-Mac", "unknown_mac")),
            "node": node,
            "source_hint": hint,
            "mode": pick_mode(hint, commands.get(cam_id).last_origin),
            "capture_ts": sanitize_tag(pick("ts", "X-Capture-Ts", "none"), "none"),
            "client_ip": self.client_address[0],
            "received_at_utc": datetime.now(timezone.utc),
        }}
        if not ring.put(item):
            self._text(503, "Ring buffer full, try again\n")
            return
        self._text(200, f"queued id={item['meta']['id'][:8]} mode={item['meta']['mode']}\n")

    def _serve_mjpeg(self, hub):
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        last_seq = -1
        try:
            idle = 0
            while idle < 15:
                frame, last_seq = hub.wait_next(last_seq, timeout=5)
                if frame is None:
                    idle += 5
                    continue
                idle = 0
                self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                                 + str(len(frame)).encode() + b"\r\n\r\n" + frame + b"\r\n")
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, fmt, *args):
        return


def main():
    worker = threading.Thread(target=consumer_loop, name="uploader", daemon=True)
    worker.start()
    stop_evt = threading.Event()
    threading.Thread(target=auto_snap_loop, args=(commands, stop_evt), daemon=True).start()

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"[HTTP] Listening on http://{HOST}:{PORT} (node={DEFAULT_NODE}, dry_run={DRY_RUN})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[HTTP] Shutting down...")
    finally:
        server.server_close()
        stop_evt.set()
        ring.stop()
        worker.join(timeout=5)


if __name__ == "__main__":
    main()
