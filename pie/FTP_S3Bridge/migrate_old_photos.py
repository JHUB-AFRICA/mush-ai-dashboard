"""Move old-layout photos into the new folders.
old: esp-captures/<node>/<cam>/<UTC date>_<UTC time>_<id>.jpg
new: esp-captures/<Nairobi date>/<node>/<cam>/<mode>/<Nairobi time>_<id>.jpg
Default = dry run (prints the plan). --apply copies. --apply --delete-old also removes originals."""
import argparse
import os
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import boto3
from botocore.exceptions import ClientError

for root in [Path(__file__).resolve().parent, *Path(__file__).resolve().parents]:
    f = root / ".env"
    if f.is_file():
        for line in f.read_text().splitlines():
            t = line.strip()
            if not t or t.startswith("#"):
                continue
            sep = "=" if "=" in t else ":" if ":" in t else None
            if sep:
                k, v = t.split(sep, 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
        break

ap = argparse.ArgumentParser()
ap.add_argument("--apply", action="store_true")
ap.add_argument("--delete-old", action="store_true")
args = ap.parse_args()
if args.delete_old and not args.apply:
    ap.error("--delete-old needs --apply")

PREFIX = os.environ.get("S3_PREFIX", "esp-captures").strip("/")
TZ = ZoneInfo(os.environ.get("LOCAL_TZ", "Africa/Nairobi"))
BUCKET = os.environ["S3_BUCKET"]
s3 = boto3.client("s3", endpoint_url=os.environ["S3_ENDPOINT"],
                  aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
                  aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
                  region_name=os.environ.get("S3_REGION", "auto"))


def head(key):
    try:
        return s3.head_object(Bucket=BUCKET, Key=key)
    except ClientError as e:
        if e.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
            return None
        raise


old = []
for page in s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=PREFIX + "/"):
    for o in page.get("Contents", []):
        parts = o["Key"].split("/")
        if len(parts) == 4 and parts[3].endswith(".jpg"):      # new-layout keys have 6 parts
            old.append(o["Key"])
print(f"{len(old)} old-layout photos found ({'APPLY' if args.apply else 'dry run'})")

modes, done, skipped, bad = Counter(), 0, 0, 0
for key in old:
    _, node, cam, fname = key.split("/")
    try:
        ts_part, short = fname[:-4].rsplit("_", 1)
        utc = datetime.strptime(ts_part, "%Y-%m-%d_%H-%M-%S").replace(tzinfo=timezone.utc)
    except ValueError:
        print("  skip (unreadable name):", key)
        bad += 1
        continue
    local = utc.astimezone(TZ)
    h = head(key)
    meta = (h or {}).get("Metadata", {})
    hint = meta.get("source-hint", "")
    mode = "boot" if hint == "boottest" else "manual" if hint == "on_demand" else "auto"
    new_key = f"{PREFIX}/{local:%Y-%m-%d}/{node}/{cam}/{mode}/{local:%H-%M-%S}_{short}.jpg"
    modes[mode] += 1

    if not args.apply:
        if sum(modes.values()) <= 10:
            print(f"  {key}\n    -> {new_key}")
        continue

    if head(new_key) is None:
        s3.copy_object(Bucket=BUCKET, Key=new_key, CopySource={"Bucket": BUCKET, "Key": key},
                       MetadataDirective="REPLACE", ContentType="image/jpeg",
                       Metadata={**meta, "mode": mode, "migrated-from": key})
        done += 1
    else:
        skipped += 1
    if args.delete_old and head(new_key) is not None:
        s3.delete_object(Bucket=BUCKET, Key=key)

print(f"modes: {dict(modes)}")
if args.apply:
    print(f"copied={done} already-there={skipped} unreadable={bad}"
          f"{' (originals deleted)' if args.delete_old else ' (originals kept)'}")
