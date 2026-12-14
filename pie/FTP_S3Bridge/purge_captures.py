
"""Delete everything under the captures prefix so you can start fresh.
Default = dry run (just counts). --apply really deletes, after you type the bucket name.
  --prefix X       default: S3_PREFIX from .env, or esp-captures
  --older-than N   only delete objects older than N days"""
import argparse
import os
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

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
ap.add_argument("--prefix", default=os.environ.get("S3_PREFIX", "esp-captures"))
ap.add_argument("--older-than", type=int, default=None, metavar="DAYS")
args = ap.parse_args()

prefix = args.prefix.strip("/") + "/"
if prefix == "/":
    sys.exit("Refusing to run with an empty prefix (that would be the whole bucket).")

BUCKET = os.environ["S3_BUCKET"]
s3 = boto3.client("s3", endpoint_url=os.environ["S3_ENDPOINT"],
                  aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
                  aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
                  region_name=os.environ.get("S3_REGION", "auto"))

try:
    if s3.get_bucket_versioning(Bucket=BUCKET).get("Status") == "Enabled":
        print("WARNING: bucket versioning is ON. Deleting leaves old versions behind, so storage is not freed.")
except Exception:
    pass


def list_all():
    cutoff = None if args.older_than is None else datetime.now(timezone.utc) - timedelta(days=args.older_than)
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=prefix):
        for o in page.get("Contents", []):
            if cutoff is None or o["LastModified"] < cutoff:
                yield o


objs = list(list_all())
kinds = Counter(Path(o["Key"]).suffix.lower() or "(none)" for o in objs)
size_mb = sum(o["Size"] for o in objs) / 1_000_000

print(f"Bucket: {BUCKET}   Prefix: {prefix}"
      f"{'   (older than ' + str(args.older_than) + ' days)' if args.older_than is not None else ''}")
print(f"Found {len(objs)} objects, {size_mb:.1f} MB   by type: {dict(kinds)}")
for o in objs[:5]:
    print("   e.g.", o["Key"])

if not objs:
    sys.exit("Nothing to delete.")
if not args.apply:
    sys.exit("\nDry run only. Nothing was deleted. Re-run with --apply to delete.")

typed = input(f"\nThis permanently deletes {len(objs)} objects. Type the bucket name ({BUCKET}) to confirm: ")
if typed.strip() != BUCKET:
    sys.exit("Name did not match. Aborted, nothing deleted.")

keys = [o["Key"] for o in objs]
deleted = failed = 0
for i in range(0, len(keys), 1000):
    chunk = keys[i:i + 1000]
    try:
        r = s3.delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": k} for k in chunk], "Quiet": True})
        errs = r.get("Errors", [])
        deleted += len(chunk) - len(errs)
        failed += len(errs)
    except ClientError as e:
        # some S3-compatible stores refuse batch delete: fall back to one at a time
        print(f"  batch delete refused ({e.response['Error']['Code']}), deleting one by one...")
        for k in chunk:
            try:
                s3.delete_object(Bucket=BUCKET, Key=k)
                deleted += 1
            except ClientError:
                failed += 1
    print(f"  {deleted}/{len(keys)} deleted")

remaining = sum(1 for _ in list_all())
print(f"Done. deleted={deleted} failed={failed} remaining under prefix={remaining}")
