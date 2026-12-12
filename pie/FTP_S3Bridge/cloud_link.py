"""Messenger: tells the backend which cameras are alive, fetches orders, hands them to the Pi."""
import json
import os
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
PI = os.environ.get("PI_LOCAL_URL", "http://127.0.0.1:8000")


def local(path, post=False):
    req = urllib.request.Request(PI + path, method="POST" if post else "GET", data=b"" if post else None)
    with urllib.request.urlopen(req, timeout=3) as r:
        return r.read().decode()


def cams_from_health(text):
    for tok in text.split():
        if tok.startswith("cams="):
            out = []
            for part in filter(None, tok[5:].split(",")):
                cam, mode, age = part.split("|")
                out.append({"cam": cam, "mode": mode, "age": None if age == "None" else float(age)})
            return out
    return []


def sync(cams):
    req = urllib.request.Request(
        BACKEND + "/api/pi/sync", method="POST",
        data=json.dumps({"cams": cams}).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {SECRET}"})
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.loads(r.read().decode())


print(f"[LINK] {PI} <-> {BACKEND}")
while True:
    try:
        res = sync(cams_from_health(local("/health")))
        for o in res.get("orders", []):
            local(f"/control?action={o['action']}&cam={o['cam']}", post=True)
            print(f"[LINK] order {o['action']} -> {o['cam']}")
    except Exception as e:
        print("[LINK] problem:", e)
    time.sleep(2)
