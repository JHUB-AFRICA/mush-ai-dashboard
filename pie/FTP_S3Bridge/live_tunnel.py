"""Keeps a Cloudflare quick tunnel open to the Pi camera manager and tells the backend its address."""
import json
import os
import re
import shutil
import subprocess
import time
import urllib.request
from pathlib import Path

for root in [Path(__file__).resolve().parent, *Path(__file__).resolve().parents]:
    f = root / ".env"
    if f.is_file():
        for line in f.read_text().splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
        break

BACKEND = os.environ["BACKEND_URL"].rstrip("/")
SECRET = os.environ["STREAM_API_SECRET"]
LOCAL = os.environ.get("PI_LOCAL_URL", "http://127.0.0.1:8000")
CLOUDFLARED = shutil.which("cloudflared") or "cloudflared"
URL_RE = re.compile(r"https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com")


def announce(url):
    for _ in range(10):
        try:
            req = urllib.request.Request(
                BACKEND + "/api/pi/live-link", method="POST",
                data=json.dumps({"streamUrl": url}).encode(),
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {SECRET}"})
            urllib.request.urlopen(req, timeout=10).read()
            print(f"[TUNNEL] announced {url}", flush=True)
            return True
        except Exception as e:
            print(f"[TUNNEL] announce failed: {e}", flush=True)
            time.sleep(5)
    return False


while True:
    proc = subprocess.Popen([CLOUDFLARED, "tunnel", "--no-autoupdate", "--url", LOCAL],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    announced = False
    for line in proc.stdout:
        print(line, end="", flush=True)
        if not announced:
            m = URL_RE.search(line)
            if m:
                announced = announce(m.group(0))
    proc.wait()
    print("[TUNNEL] cloudflared stopped, restarting in 5 s", flush=True)
    time.sleep(5)
