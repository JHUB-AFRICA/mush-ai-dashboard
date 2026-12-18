/**
 * Capture listing & S3 moving-average auto-deduplication.
 * When ESP32-CAMs brownout-reset repeatedly, they flood S3 with near-identical
 * bootup frames within minutes. This module keeps the newest representative
 * per rolling window (10-15 min) and deletes older similar duplicates in S3.
 */

type ReplyFn = (data: unknown, status?: number, req?: Request, extraHeaders?: Record<string, string>) => Response;

interface CaptureObject {
  key: string;
  cam: string;
  node: string;
  takenAtMs: number;
  takenAt: string;
  size: number;
}

function parseCaptureKey(o: any): CaptureObject | null {
  if (!o?.key || !/\.(jpe?g)$/i.test(o.key)) return null;
  const parts = String(o.key).split("/").filter(Boolean);
  const camIdx = parts.findIndex((part: string) => /^cam[-_ ]?\d+/i.test(part));
  const cam = camIdx >= 0 ? parts[camIdx] : parts[2] ?? "cam";
  const node = camIdx > 0 ? parts[camIdx - 1] : parts[1] ?? "";
  const takenAtMs = +new Date(o.lastModified);
  if (!Number.isFinite(takenAtMs)) return null;
  return {
    key: o.key,
    cam,
    node,
    takenAtMs,
    takenAt: new Date(takenAtMs).toISOString(),
    size: typeof o.size === "number" && Number.isFinite(o.size) ? o.size : 0,
  };
}

/**
 * Given chronologically-sorted captures for one camera, select older similar
 * duplicates inside the rolling window while keeping the newest frame per burst.
 */
export function findSimilarDuplicates(
  items: CaptureObject[],
  windowMs: number,
  sizeTolerance: number,
  avgCount: number,
): { keep: CaptureObject[]; deleteKeys: string[] } {
  if (items.length <= 1) return { keep: items, deleteKeys: [] };

  const sorted = [...items].sort((a, b) => a.takenAtMs - b.takenAtMs);
  const keep: CaptureObject[] = [];
  const deleteKeys: string[] = [];

  let anchor: CaptureObject | null = null;
  let windowSizes: number[] = [];

  for (const cur of sorted) {
    if (!anchor || cur.size <= 0 || anchor.size <= 0) {
      if (anchor) keep.push(anchor);
      anchor = cur;
      windowSizes = cur.size > 0 ? [cur.size] : [];
      continue;
    }

    const withinWindow = cur.takenAtMs - anchor.takenAtMs <= windowMs;
    const movingAvg = windowSizes.reduce((sum, s) => sum + s, 0) / windowSizes.length;
    const sizeDelta = Math.abs(cur.size - movingAvg) / movingAvg;

    if (withinWindow && sizeDelta <= sizeTolerance) {
      // Similar frame within rolling window: drop older anchor, keep newer frame.
      deleteKeys.push(anchor.key);
      anchor = cur;
      windowSizes.push(cur.size);
      if (windowSizes.length > avgCount) windowSizes.shift();
    } else {
      keep.push(anchor);
      anchor = cur;
      windowSizes = [cur.size];
    }
  }

  if (anchor) keep.push(anchor);
  return { keep, deleteKeys };
}

export function makeCaptureRoutes(s3: any, reply: ReplyFn) {
  const autoDedup = process.env.CAPTURE_AUTODEDUP !== "false";
  const windowMinutes = Math.min(Math.max(Number(process.env.CAPTURE_DEDUP_WINDOW_MINUTES || process.env.DEDUP_WINDOW_MINUTES) || 15, 1), 120);
  const windowMs = windowMinutes * 60_000;
  const sizeTolerance = Math.min(Math.max(Number(process.env.CAPTURE_DEDUP_SIZE_TOLERANCE || process.env.DEDUP_SIZE_TOLERANCE) || 0.08, 0.01), 0.5);
  const avgCount = Math.min(Math.max(Number(process.env.CAPTURE_DEDUP_AVG_COUNT || process.env.DEDUP_AVG_COUNT) || 10, 2), 50);
  const sweepIntervalMs = Math.max(30, Number(process.env.CAPTURE_DEDUP_INTERVAL_SECONDS) || 300) * 1000;

  let lastSweepAt = 0;
  let sweeping = false;

  async function listParsedCaptures(): Promise<CaptureObject[]> {
    const res: any = await s3.list({ prefix: "esp-captures/", maxKeys: 1000 });
    return (res.contents ?? [])
      .map(parseCaptureKey)
      .filter((c: CaptureObject | null): c is CaptureObject => c !== null);
  }

  async function runDedupSweep(captures: CaptureObject[], force = false): Promise<{ kept: CaptureObject[]; deleted: number }> {
    const byCam = new Map<string, CaptureObject[]>();
    for (const c of captures) {
      const group = byCam.get(c.cam) ?? [];
      group.push(c);
      byCam.set(c.cam, group);
    }

    const kept: CaptureObject[] = [];
    const deleteKeys: string[] = [];
    for (const group of byCam.values()) {
      const res = findSimilarDuplicates(group, windowMs, sizeTolerance, avgCount);
      kept.push(...res.keep);
      deleteKeys.push(...res.deleteKeys);
    }

    let deleted = 0;
    const now = Date.now();
    if (deleteKeys.length > 0 && !sweeping && (force || (autoDedup && now - lastSweepAt >= 60_000))) {
      sweeping = true;
      lastSweepAt = now;
      const toDelete = deleteKeys.slice(0, 100);
      try {
        const results = await Promise.allSettled(toDelete.map((k) => s3.delete(k)));
        deleted = results.filter((r) => r.status === "fulfilled").length;
        if (deleted > 0) {
          console.log(
            `[CAPTURES] Auto-deleted ${deleted}/${deleteKeys.length} similar bootup/duplicate image(s) within ${windowMinutes}m window.`,
          );
        }
      } finally {
        sweeping = false;
      }
    }

    return { kept, deleted };
  }

  if (s3 && autoDedup) {
    // Periodic server-side S3 cleanup so bootup bursts are trimmed even when no browser is open.
    const dedupTimer = setInterval(() => {
      void listParsedCaptures()
        .then((parsed) => runDedupSweep(parsed, false))
        .catch((err) => console.error("[CAPTURES] Background dedupe sweep failed:", err));
    }, sweepIntervalMs);
    if (typeof (dedupTimer as any).unref === "function") (dedupTimer as any).unref();
  }

  return async function handleCaptures(req: Request, url: URL): Promise<Response | null> {
    if (req.method === "GET" && url.pathname === "/api/captures") {
      if (!s3) return reply({ success: false, error: "S3 not configured" }, 503, req);
      const parsed = await listParsedCaptures();

      const { kept } = autoDedup
        ? await runDedupSweep(parsed, false)
        : { kept: parsed };

      const captures = kept
        .sort((a, b) => b.takenAtMs - a.takenAtMs)
        .slice(0, 60)
        .map((c) => ({
          key: c.key,
          cam: c.cam,
          node: c.node,
          takenAt: c.takenAt,
          url: s3.presign(c.key, { expiresIn: 3600 }),
        }));

      return reply({ success: true, captures }, 200, req);
    }

    if (req.method === "POST" && url.pathname === "/api/captures/dedupe") {
      if (!s3) return reply({ success: false, error: "S3 not configured" }, 503, req);
      const parsed = await listParsedCaptures();
      const { kept, deleted } = await runDedupSweep(parsed, true);
      return reply({ success: true, scanned: parsed.length, kept: kept.length, deleted }, 200, req);
    }

    return null;
  };
}
