"""Order queue for the ESP32 + latest live frame."""
import os
import subprocess
import tempfile
import threading
import time

STREAM_MAX_SECONDS = int(os.environ.get("STREAM_MAX_SECONDS", 300))
SNAP_EXPIRY_SECONDS = int(os.environ.get("SNAP_EXPIRY_SECONDS", 60))
AUTO_SNAP_MINUTES = float(os.environ.get("AUTO_SNAP_MINUTES", 0))  # 0 = off


class CommandState:
    def __init__(self):
        self._lock = threading.Lock()
        self._snap_at = 0.0
        self._snap_origin = "manual"
        self._stream_until = 0.0
        self._last_poll = 0.0
        self.last_origin = "manual"   # who ordered the snap just handed out

    def push(self, action, origin="manual"):
        action = (action or "").lower().strip()
        now = time.monotonic()
        with self._lock:
            if action in ("snap", "capture"):
                self._snap_at = now
                self._snap_origin = origin
            elif action == "stream":
                self._snap_at = 0.0
                self._stream_until = now + STREAM_MAX_SECONDS
            elif action in ("stop", "idle", "sleep"):
                self._stream_until = 0.0
            else:
                return False
        return True

    def next_for_camera(self):
        now = time.monotonic()
        with self._lock:
            self._last_poll = now
            if self._stream_until > now:
                return "stream"
            if self._snap_at and now - self._snap_at <= SNAP_EXPIRY_SECONDS:
                self._snap_at = 0.0
                self.last_origin = self._snap_origin
                return "snap"
            self._snap_at = 0.0
            return "idle"

    def camera_age(self):
        with self._lock:
            return None if not self._last_poll else round(time.monotonic() - self._last_poll, 1)

    def mode(self):
        with self._lock:
            if self._stream_until > time.monotonic():
                return "stream"
            return "snap-pending" if self._snap_at else "idle"


class FrameHub:
    def __init__(self):
        self._cond = threading.Condition()
        self._frame = None
        self._seq = 0
        self._ts = 0.0

    def put(self, jpg):
        with self._cond:
            self._frame = jpg
            self._seq += 1
            self._ts = time.monotonic()
            self._cond.notify_all()

    def latest(self):
        with self._cond:
            return self._frame

    def age(self):
        with self._cond:
            return float("inf") if not self._ts else time.monotonic() - self._ts

    def wait_next(self, last_seq, timeout=5.0):
        with self._cond:
            if self._seq == last_seq:
                self._cond.wait(timeout=timeout)
            if self._seq == last_seq:
                return None, last_seq
            return self._frame, self._seq


RECORD_SECONDS = int(os.environ.get("RECORD_SECONDS", 30))
MAX_RECORD_FRAMES = int(os.environ.get("MAX_RECORD_FRAMES", 1500))
VIDEO_CODEC = os.environ.get("VIDEO_CODEC", "libx264")


class Recorder:
    """Collects live frames for a few seconds; the caller turns them into a clip."""

    def __init__(self):
        self._lock = threading.Lock()
        self._state = "idle"          # idle | waiting | recording
        self._frames = []
        self._secs = 0
        self._t0 = 0.0
        self._wait_until = 0.0
        self._last_add = 0.0

    def _expire(self, now):
        if self._state == "waiting" and now > self._wait_until:
            self._state = "idle"
        if self._state == "recording" and now - self._last_add > 15:
            self._state, self._frames = "idle", []

    def request(self, secs):
        now = time.monotonic()
        with self._lock:
            self._expire(now)
            if self._state != "idle":
                return False
            self._state, self._secs, self._frames = "waiting", secs, []
            self._wait_until = now + 30
            return True

    def state(self):
        with self._lock:
            self._expire(time.monotonic())
            return self._state

    def add(self, jpg):
        """Call for every live frame. Returns (frames, seconds) when a clip is complete."""
        now = time.monotonic()
        with self._lock:
            self._expire(now)
            if self._state == "waiting":
                self._state, self._t0 = "recording", now
            if self._state != "recording":
                return None
            self._last_add = now
            if len(self._frames) < MAX_RECORD_FRAMES:
                self._frames.append(jpg)
            if now - self._t0 >= self._secs:
                done = (self._frames, now - self._t0)
                self._state, self._frames = "idle", []
                return done
        return None


def build_mp4(frames, seconds):
    """JPEG frames -> mp4 bytes (needs ffmpeg). None if it fails."""
    if len(frames) < 2:
        return None
    fps = max(1.0, min(30.0, len(frames) / max(seconds, 0.1)))
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "clip.mp4")
        cmd = ["ffmpeg", "-y", "-loglevel", "error",
               "-f", "image2pipe", "-framerate", f"{fps:.2f}", "-vcodec", "mjpeg", "-i", "-",
               "-vcodec", VIDEO_CODEC, "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
        if VIDEO_CODEC == "libx264":
            cmd += ["-preset", "veryfast"]
        cmd.append(out)
        try:
            r = subprocess.run(cmd, input=b"".join(frames), capture_output=True, timeout=180)
        except (FileNotFoundError, subprocess.TimeoutExpired) as e:
            print("[VIDEO] ffmpeg problem:", e)
            return None
        if r.returncode != 0:
            print("[VIDEO] ffmpeg failed:", r.stderr.decode(errors="replace")[:300])
            return None
        with open(out, "rb") as f:
            return f.read()


class Registry:
    """One object per camera id, created on first use."""

    def __init__(self, factory):
        self._factory = factory
        self._items = {}
        self._lock = threading.Lock()

    def get(self, cam):
        with self._lock:
            if cam not in self._items:
                self._items[cam] = self._factory()
            return self._items[cam]

    def items(self):
        with self._lock:
            return list(self._items.items())


def auto_snap_loop(registry, stop):
    if AUTO_SNAP_MINUTES <= 0:
        return
    print(f"[AUTO] Snapshot every {AUTO_SNAP_MINUTES} min")
    while not stop.wait(AUTO_SNAP_MINUTES * 60):
        for cam, state in registry.items():
            state.push("snap", origin="auto")
            print(f"[AUTO] snap queued for {cam}")
