from __future__ import annotations

import os
import tempfile
import threading
import time
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import uuid
import json
import math
import urllib.error
import urllib.request

import boto3
from botocore.exceptions import BotoCoreError, ClientError


# ---------------------------------------------------------------------------
# 1. Load .env and configuration
# ---------------------------------------------------------------------------
def load_env_upwards() -> None:
    search_roots = [Path(__file__).resolve().parent, Path.cwd()]
    env_file = None

    for root in search_roots:
        for candidate in [root, *root.parents]:
            p = candidate / ".env"
            if p.is_file():
                env_file = p
                break
        if env_file:
            break

    if not env_file:
        return

    for line in env_file.read_text().splitlines():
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

load_env_upwards()

HOST = os.environ.get("HTTP_HOST", "0.0.0.0")
PORT = int(os.environ.get("HTTP_PORT", 8000))
RING_CAPACITY = int(os.environ.get("RING_BUFFER_SIZE", 64))
MAX_IMAGE_BYTES = int(os.environ.get("MAX_IMAGE_BYTES", 2 * 1024 * 1024))  # 2 MB
DROP_OLDEST_ON_FULL = os.environ.get("DROP_OLDEST_ON_FULL", "true").lower() == "true"
S3_PREFIX = os.environ.get("S3_PREFIX", "esp-captures").strip("/")
MAX_RETRIES = int(os.environ.get("S3_MAX_RETRIES", 3))
DEDUP_ENABLED = os.environ.get("DEDUP_ENABLED", os.environ.get("CAPTURE_AUTODEDUP", "true")).lower() == "true"
DEDUP_WINDOW_MINUTES = max(1.0, min(float(os.environ.get("DEDUP_WINDOW_MINUTES", os.environ.get("CAPTURE_DEDUP_WINDOW_MINUTES", 15))), 120.0))
DEDUP_SIZE_TOLERANCE = max(0.01, min(float(os.environ.get("DEDUP_SIZE_TOLERANCE", os.environ.get("CAPTURE_DEDUP_SIZE_TOLERANCE", 0.08))), 0.5))
DEDUP_AVG_COUNT = max(2, min(int(os.environ.get("DEDUP_AVG_COUNT", os.environ.get("CAPTURE_DEDUP_AVG_COUNT", 10))), 50))
DEDUP_MIN_HIST_SIMILARITY = max(0.5, min(float(os.environ.get("DEDUP_MIN_HIST_SIMILARITY", 0.92)), 0.999))

# Default role/node tag (e.g., "toppie", "leftpie", "bridgeai")
DEFAULT_NODE = os.environ.get("NODE_NAME", os.uname().nodename)

s3 = boto3.client(
    "s3",
    endpoint_url=os.environ["S3_ENDPOINT"],
    aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
    aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
    region_name=os.environ.get("S3_REGION", "auto"),
)
BUCKET = os.environ["S3_BUCKET"]


def _resolve_api_base() -> str:
    raw = (os.environ.get("MUSH_API_URL") or os.environ.get("BACKEND_API_URL") or "https://ce9wvhakoaezqngxez6qx1b3.fra.prisma.build").strip().rstrip("/")
    if raw.endswith("/api/stream"):
        raw = raw[: -len("/stream")]
    elif not raw.endswith("/api"):
        raw = f"{raw}/api"
    return raw


# Dashboard API base (ends with /api, no trailing slash) used for snapshot signalling.
MUSH_API_URL = _resolve_api_base()
BACKEND_API_SECRET = os.environ.get("BACKEND_API_SECRET") or os.environ.get("STREAM_API_SECRET") or ""
TMP_DIR = Path(os.environ.get("TMP_UPLOAD_DIR", "./tmp_uploads"))
TMP_DIR.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# 2. Thread-safe Bounded Ring Buffer (Producer / Consumer)
# ---------------------------------------------------------------------------
class ImageRingBuffer:
    def __init__(self, capacity: int, drop_oldest: bool = True):
        self.capacity = capacity
        self.drop_oldest = drop_oldest
        self._buf = deque()
        self._lock = threading.Lock()
        self._not_empty = threading.Condition(self._lock)
        self._stop = False
        self.total_enqueued = 0
        self.total_dropped = 0
        self.total_uploaded = 0
        self.total_failed = 0
        self.total_dedup_skipped = 0

    def put(self, item: dict) -> bool:
        with self._not_empty:
            if len(self._buf) >= self.capacity:
                if self.drop_oldest:
                    self._buf.popleft()
                    self.total_dropped += 1
                else:
                    self.total_dropped += 1
                    return False
            self._buf.append(item)
            self.total_enqueued += 1
            self._not_empty.notify()
            return True

    def get(self, timeout: float = 1.0):
        with self._not_empty:
            while not self._buf and not self._stop:
                self._not_empty.wait(timeout=timeout)
            if self._buf:
                return self._buf.popleft()
            return None

    def stop(self) -> None:
        with self._not_empty:
            self._stop = True
            self._not_empty.notify_all()

    def stats(self) -> dict:
        with self._lock:
            return {
                "buffered": len(self._buf),
                "capacity": self.capacity,
                "enqueued": self.total_enqueued,
                "dropped": self.total_dropped,
                "uploaded": self.total_uploaded,
                "failed": self.total_failed,
                "dedup_skipped": self.total_dedup_skipped,
            }

    def record_dedup_skipped(self) -> None:
        with self._lock:
            self.total_dedup_skipped += 1

    def record_upload(self, ok: bool) -> None:
        with self._lock:
            if ok:
                self.total_uploaded += 1
            else:
                self.total_failed += 1


ring = ImageRingBuffer(capacity=RING_CAPACITY, drop_oldest=DROP_OLDEST_ON_FULL)


# ---------------------------------------------------------------------------
# 2b. Moving-average bootup/duplicate filter (per camera, 10-15 min window)
# ---------------------------------------------------------------------------
_recent_frames: dict[str, deque] = {}
_recent_frames_lock = threading.Lock()


def _jpeg_payload_signature(raw_body: bytes) -> list[float]:
    """32-bin normalized histogram over JPEG scan bytes (past header) for fast similarity."""
    sos = raw_body.find(b"\xff\xda")
    payload = raw_body[sos + 2 :] if sos >= 0 and sos + 2 < len(raw_body) else raw_body[min(512, len(raw_body)) :]
    if not payload:
        payload = raw_body
    # Sample evenly up to 4096 bytes so CPU stays tiny on Raspberry Pi
    step = max(1, len(payload) // 4096)
    bins = [0.0] * 32
    for b in payload[::step]:
        bins[b >> 3] += 1.0
    norm = math.sqrt(sum(v * v for v in bins)) or 1.0
    return [v / norm for v in bins]


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def is_duplicate_within_window(node: str, cam_id: str, source_hint: str, raw_body: bytes) -> bool:
    """Return True if a non-snapshot frame matches the camera's moving average within DEDUP_WINDOW_MINUTES."""
    if not DEDUP_ENABLED or source_hint.lower() == "snapshot":
        return False

    now = time.time()
    cutoff = now - (DEDUP_WINDOW_MINUTES * 60.0)
    key = f"{node}:{cam_id}"
    size = len(raw_body)
    sig = _jpeg_payload_signature(raw_body)

    with _recent_frames_lock:
        window = _recent_frames.setdefault(key, deque(maxlen=DEDUP_AVG_COUNT))
        while window and window[0][0] < cutoff:
            window.popleft()

        if window:
            avg_size = sum(item[1] for item in window) / len(window)
            avg_sig = [sum(item[2][i] for item in window) / len(window) for i in range(32)]
            avg_norm = math.sqrt(sum(v * v for v in avg_sig)) or 1.0
            avg_sig = [v / avg_norm for v in avg_sig]

            size_delta = abs(size - avg_size) / max(avg_size, 1.0)
            hist_sim = _cosine_similarity(sig, avg_sig)
            if size_delta <= DEDUP_SIZE_TOLERANCE and hist_sim >= DEDUP_MIN_HIST_SIMILARITY:
                window.append((now, size, sig))
                print(
                    f"[DEDUP] Skipping similar frame cam={cam_id} hint={source_hint} "
                    f"bytes={size} avg={avg_size:.0f} delta={size_delta:.1%} sim={hist_sim:.3f}"
                )
                return True

        window.append((now, size, sig))
        return False


# ---------------------------------------------------------------------------
# 3. Consumer Worker: Uploads buffered images + metadata to S3
# ---------------------------------------------------------------------------
def sanitize_tag(value: str, fallback: str = "unknown") -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in ("-", "_", ":") else "_" for ch in (value or "").strip())
    return cleaned[:64] or fallback


def consumer_loop() -> None:
    print("[CONSUMER] Started S3 upload worker.")
    while True:
        item = ring.get(timeout=1.0)
        if item is None:
            with ring._not_empty:
                if ring._stop:
                    break
            continue

        meta = item["meta"]
        data = item["bytes"]
        ts_str = meta["received_at_utc"].strftime("%Y-%m-%d_%H-%M-%S")
        s3_key = f"{S3_PREFIX}/{meta['node']}/{meta['cam_id']}/{ts_str}_{meta['id'][:8]}.jpg"

        # S3 user metadata values must be ASCII strings
        s3_metadata = {
            "cam-id": str(meta["cam_id"]),
            "mac": str(meta["mac"]),
            "node": str(meta["node"]),
            "source-hint": str(meta["source_hint"]),
            "client-ip": str(meta["client_ip"]),
            "received-utc": meta["received_at_utc"].isoformat(),
            "capture-ts": str(meta["capture_ts"]),
            "byte-size": str(len(data)),
        }

        tmp_path = None
        uploaded = False
        try:
            with tempfile.NamedTemporaryFile(dir=TMP_DIR, suffix=".jpg", delete=False) as tf:
                tf.write(data)
                tmp_path = Path(tf.name)

            for attempt in range(1, MAX_RETRIES + 1):
                try:
                    s3.upload_file(
                        str(tmp_path),
                        BUCKET,
                        s3_key,
                        ExtraArgs={
                            "ContentType": "image/jpeg",
                            "Metadata": s3_metadata,
                        },
                    )
                    uploaded = True
                    ring.record_upload(True)
                    print(
                        f"[OK] cam={meta['cam_id']} node={meta['node']} "
                        f"bytes={len(data)} -> s3://{BUCKET}/{s3_key}"
                    )
                    break
                except (BotoCoreError, ClientError, Exception) as exc:
                    print(f"[WARN] Attempt {attempt}/{MAX_RETRIES} failed for {s3_key}: {exc}")
                    if attempt < MAX_RETRIES:
                        time.sleep(min(2 ** attempt, 8))

            if not uploaded:
                ring.record_upload(False)
                print(f"[ERR] Giving up on {s3_key} after {MAX_RETRIES} attempts.")
        finally:
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)

    print("[CONSUMER] Stopped.")


# ---------------------------------------------------------------------------
# 3b. Snapshot signalling: dashboard -> API -> bridge -> ESP32 camera
# When a camera uploads, ask the API whether a snapshot was requested for
# it; if so, tell the camera (response header) to take one more frame.
# The NEXT upload from that camera completes the request.
# ---------------------------------------------------------------------------
_signaled_snapshots: dict[str, str] = {}
_signaled_lock = threading.Lock()


def _api_json(method: str, path: str, payload: dict | None = None):
    """Best-effort JSON call to the dashboard API; None on any failure."""
    try:
        data = json.dumps(payload).encode() if payload is not None else None
        headers = {"Content-Type": "application/json"}
        if BACKEND_API_SECRET:
            headers["Authorization"] = f"Bearer {BACKEND_API_SECRET}"
        request = urllib.request.Request(
            f"{MUSH_API_URL}{path}",
            data=data,
            method=method,
            headers=headers,
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            return json.loads(response.read().decode("utf-8") or "{}")
    except Exception as exc:
        print(f"[SNAPSHOT] API call {method} {path} failed: {exc}")
        return None


def complete_snapshot(cam_id: str, request_id: str) -> None:
    _api_json("POST", f"/cameras/{cam_id}/snapshot/complete", {"requestId": request_id})


def note_upload_for_snapshot(cam_id: str) -> bool:
    """Return True when the camera should take one additional snapshot."""
    with _signaled_lock:
        request_id = _signaled_snapshots.pop(cam_id, None)
    if request_id:
        # This upload IS the requested snapshot: mark it completed.
        threading.Thread(target=complete_snapshot, args=(cam_id, request_id), daemon=True).start()
        print(f"[SNAPSHOT] cam={cam_id} requested snapshot uploaded (request {request_id})")
        return False
    data = _api_json("GET", f"/cameras/{cam_id}/snapshot/pending")
    if data and data.get("pending") and data.get("request"):
        request_id = data["request"]["id"]
        with _signaled_lock:
            _signaled_snapshots[cam_id] = request_id
        print(f"[SNAPSHOT] cam={cam_id} snapshot requested ({request_id}); signalling camera")
        return True
    return False


# ---------------------------------------------------------------------------
# 4. Producer HTTP Server: Accepts POST /upload and GET /health
# ---------------------------------------------------------------------------
class UploadHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send_json(self, status_code: int, payload_text: str, extra_headers: dict | None = None) -> None:
        body = payload_text.encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            st = ring.stats()
            msg = (
                f"status=ok node={DEFAULT_NODE} buffered={st['buffered']}/{st['capacity']} "
                f"enqueued={st['enqueued']} uploaded={st['uploaded']} "
                f"dropped={st['dropped']} failed={st['failed']} "
                f"dedup_skipped={st['dedup_skipped']}\n"
            )
            self._send_json(200, msg)
            return
        self._send_json(404, "not found\n")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/upload":
            self._send_json(404, "not found\n")
            return

        content_length_raw = self.headers.get("Content-Length")
        if not content_length_raw:
            self._send_json(411, "Content-Length required\n")
            return

        try:
            content_length = int(content_length_raw)
        except ValueError:
            self._send_json(400, "Invalid Content-Length\n")
            return

        if content_length <= 0 or content_length > MAX_IMAGE_BYTES:
            self._send_json(413, f"Payload size must be 1..{MAX_IMAGE_BYTES} bytes\n")
            return

        raw_body = self.rfile.read(content_length)
        if len(raw_body) != content_length:
            self._send_json(400, "Incomplete body read\n")
            return

        # Basic JPEG SOI check (0xFF 0xD8)
        if not (len(raw_body) >= 2 and raw_body[0] == 0xFF and raw_body[1] == 0xD8):
            self._send_json(400, "Expected JPEG image bytes\n")
            return

        query = parse_qs(parsed.query)

        def pick(q_key: str, h_key: str, default: str = "") -> str:
            if q_key in query and query[q_key]:
                return query[q_key][0]
            return self.headers.get(h_key, default)

        cam_id = sanitize_tag(pick("cam", "X-Cam-Id", "unknown_cam"))
        mac = sanitize_tag(pick("mac", "X-Cam-Mac", "unknown_mac"))
        node = sanitize_tag(pick("node", "X-Node-Name", DEFAULT_NODE))
        source_hint = sanitize_tag(pick("pos", "X-Source-Hint", node))
        capture_ts = sanitize_tag(pick("ts", "X-Capture-Ts", "none"), fallback="none")

        if is_duplicate_within_window(node, cam_id, source_hint, raw_body):
            ring.record_dedup_skipped()
            take_snapshot = note_upload_for_snapshot(cam_id)
            self._send_json(
                200,
                f"skipped-duplicate cam={cam_id} takeSnapshot={'true' if take_snapshot else 'false'}\n",
                {"X-Take-Snapshot": "1" if take_snapshot else "0"},
            )
            return

        item = {
            "bytes": raw_body,
            "meta": {
                "id": uuid.uuid4().hex,
                "cam_id": cam_id,
                "mac": mac,
                "node": node,
                "source_hint": source_hint,
                "capture_ts": capture_ts,
                "client_ip": self.client_address[0],
                "received_at_utc": datetime.now(timezone.utc),
            },
        }

        accepted = ring.put(item)
        if not accepted:
            self._send_json(503, "Ring buffer full, try again\n")
            return

        take_snapshot = note_upload_for_snapshot(cam_id)
        self._send_json(
            200,
            f"queued id={item['meta']['id'][:8]} cam={cam_id} "
            f"takeSnapshot={'true' if take_snapshot else 'false'}\n",
            {"X-Take-Snapshot": "1" if take_snapshot else "0"},
        )

    def log_message(self, fmt: str, *args) -> None:
        # Keep console output clean; errors/uploads are logged explicitly
        return


def main() -> None:
    worker = threading.Thread(target=consumer_loop, name="s3-upload-consumer", daemon=True)
    worker.start()

    server = ThreadingHTTPServer((HOST, PORT), UploadHandler)
    print(f"[HTTP] Listening on http://{HOST}:{PORT} (node={DEFAULT_NODE}, ring={RING_CAPACITY})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[HTTP] Shutting down...")
    finally:
        server.server_close()
        ring.stop()
        worker.join(timeout=5)


if __name__ == "__main__":
    main()
