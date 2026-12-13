/** Camera routes. Heartbeats and orders live in MEMORY (they expire in seconds anyway),
 *  so camera traffic costs zero database operations. Only the rarely-changing live link
 *  touches the database, and it is cached. Photos and videos come from S3, not the database. */
const PREFIX = "esp-captures";
const ACTIONS = ["snap", "stream", "stop", "record"];
const ORDER_TTL_MS = 120_000;
const CAM_RE = /^[\w:-]{1,64}$/;

type Status = { mode: string; ageSec: number | null; seen: number };
type Order = { cam: string; action: string; at: number };

export function makeCameraRoutes(sql: any, s3: any, reply: (d: unknown, s?: number) => Response, secret?: string) {
  const status = new Map<string, Status>();   // cam -> last report from the Pi
  let orders: Order[] = [];                   // buttons pressed on the dashboard, not yet collected

  let linkReady: Promise<void> | null = null;
  const ensureLinkTable = () => {
    linkReady ??= (async () => {
      await sql.unsafe(`CREATE TABLE IF NOT EXISTS "StreamLink" (
        "id" TEXT PRIMARY KEY, "url" TEXT NOT NULL, "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now())`);
    })().catch((e) => { linkReady = null; throw e; });
    return linkReady;
  };
  let liveCache: { at: number; base: string | null } | null = null;

  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" });
  const lastDays = (n: number) => Array.from({ length: n }, (_, i) => dayFmt.format(new Date(Date.now() - i * 86400000)));

  const photoCache = new Map<number, { at: number; photos: any[] }>();
  async function listPhotos(days: number) {
    const hit = photoCache.get(days);
    if (hit && Date.now() - hit.at < 8000) return hit.photos;
    if (!s3) return [];
    const lists: any[] = await Promise.all(lastDays(days).map((d) => s3.list({ prefix: `${PREFIX}/${d}/`, maxKeys: 1000 })));
    const photos = lists.flatMap((r) => r.contents ?? [])
      .filter((o: any) => o.key.endsWith(".jpg") || o.key.endsWith(".mp4"))
      .map((o: any) => {
        const [, date, node, cam, mode] = o.key.split("/");
        const [hh, mm, ss] = (o.key.split("/").pop() ?? "").split("_")[0].split("-");
        const t = new Date(`${date}T${hh}:${mm}:${ss}+03:00`);   // file name holds Nairobi time
        const takenAt = (isNaN(t.getTime()) ? new Date(o.lastModified) : t).toISOString();
        return { key: o.key, date, node, cam, mode, kind: o.key.endsWith(".mp4") ? "video" : "photo", takenAt };
      });
    photoCache.set(days, { at: Date.now(), photos });
    return photos;
  }

  const withUrl = (p: any) => ({ ...p, url: s3.presign(p.key, { expiresIn: 3600 }) });

  function statusOf(st?: Status) {
    if (!st) return { online: false, mode: "offline", camAge: null };
    const since = (Date.now() - st.seen) / 1000;
    const online = since < 15 && st.ageSec != null && st.ageSec + since < 20;
    return { online, mode: online ? st.mode : "offline", camAge: st.ageSec };
  }

  const authed = (req: Request) => !!secret && req.headers.get("authorization") === `Bearer ${secret}`;

  return async function handle(req: Request, url: URL): Promise<Response | null> {
    const p = url.pathname;
    if (!p.startsWith("/api/cameras") && !p.startsWith("/api/pi/")) return null;

    // Pi -> backend: "these cameras are alive; any orders?"   (memory only)
    if (req.method === "POST" && p === "/api/pi/sync") {
      if (!authed(req)) return reply({ success: false, error: "unauthorized" }, 401);
      const b: any = await req.json();
      const now = Date.now();
      for (const c of Array.isArray(b.cams) ? b.cams : []) {
        if (typeof c.cam !== "string" || !CAM_RE.test(c.cam)) continue;
        status.set(c.cam, { mode: String(c.mode ?? "idle"), ageSec: typeof c.age === "number" ? c.age : null, seen: now });
      }
      const out = orders.filter((o) => now - o.at < ORDER_TTL_MS).sort((a, b) => a.at - b.at)
        .map((o) => ({ cam: o.cam, action: o.action }));
      orders = [];   // everything fresh is handed over exactly once
      return reply({ success: true, orders: out });
    }

    // Pi -> backend: public address of the Pi's live picture (rare; saved to the database and cached)
    if (req.method === "POST" && p === "/api/pi/live-link") {
      if (!authed(req)) return reply({ success: false, error: "unauthorized" }, 401);
      const b: any = await req.json();
      if (typeof b.streamUrl !== "string" || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/?$/.test(b.streamUrl))
        return reply({ success: false, error: "streamUrl must be a trycloudflare https link" }, 400);
      await ensureLinkTable();
      await sql`INSERT INTO "StreamLink" ("id","url") VALUES ('esp-live', ${b.streamUrl})
        ON CONFLICT ("id") DO UPDATE SET "url"=EXCLUDED."url","updatedAt"=now()`;
      liveCache = { at: Date.now(), base: b.streamUrl.replace(/\/+$/, "") };
      return reply({ success: true });
    }

    // Dashboard: list of camera folders
    if (req.method === "GET" && p === "/api/cameras") {
      const photos = await listPhotos(7);
      const byCam = new Map<string, any>();
      for (const ph of photos.filter((x: any) => x.kind === "photo")) {
        const c = byCam.get(ph.cam) ?? { cam: ph.cam, node: ph.node, count: 0, latest: null };
        c.count++;
        if (!c.latest || ph.takenAt > c.latest.takenAt) c.latest = ph;
        byCam.set(ph.cam, c);
      }
      for (const cam of status.keys()) if (!byCam.has(cam)) byCam.set(cam, { cam, node: null, count: 0, latest: null });
      const cameras = [...byCam.values()]
        .map((c) => ({ ...c, ...statusOf(status.get(c.cam)), latest: c.latest && withUrl(c.latest) }))
        .sort((a, b) => a.cam.localeCompare(b.cam));
      return reply({ success: true, cameras });
    }

    const m = p.match(/^\/api\/cameras\/([\w:-]{1,64})\/(command|state|photos|videos|live)$/);
    if (!m) return null;
    const [, cam, what] = m;

    if (req.method === "POST" && what === "command") {
      const b: any = await req.json();
      if (!ACTIONS.includes(b.action)) return reply({ success: false, error: "action must be snap|stream|stop|record" }, 400);
      const now = Date.now();
      orders = orders.filter((o) => now - o.at < ORDER_TTL_MS);
      const dup = orders.some((o) => o.cam === cam && o.action === b.action && now - o.at < 5000);
      if (!dup && orders.length < 50) orders.push({ cam, action: b.action, at: now });
      return reply({ success: true }, 201);
    }

    if (req.method === "GET" && what === "state") {
      const now = Date.now();
      const pending = orders.filter((o) => o.cam === cam && now - o.at < ORDER_TTL_MS).length;
      return reply({ success: true, cam, ...statusOf(status.get(cam)), pending });
    }

    if (req.method === "GET" && what === "photos") {
      if (!s3) return reply({ success: false, error: "S3 not configured" }, 503);
      const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "3", 10) || 3, 1), 14);
      const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "60", 10) || 60, 1), 200);
      const mode = url.searchParams.get("mode");
      const photos = (await listPhotos(days))
        .filter((x) => x.kind === "photo" && x.cam === cam && (!mode || x.mode === mode))
        .sort((a, b) => +new Date(b.takenAt) - +new Date(a.takenAt))
        .slice(0, limit)
        .map(withUrl);
      return reply({ success: true, photos });
    }

    if (req.method === "GET" && what === "videos") {
      if (!s3) return reply({ success: false, error: "S3 not configured" }, 503);
      const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "7", 10) || 7, 1), 14);
      const videos = (await listPhotos(days))
        .filter((x) => x.kind === "video" && x.cam === cam)
        .sort((a, b) => +new Date(b.takenAt) - +new Date(a.takenAt))
        .slice(0, 30)
        .map(withUrl);
      return reply({ success: true, videos });
    }

    if (req.method === "GET" && what === "live") {
      if (!liveCache || Date.now() - liveCache.at > 60000) {
        await ensureLinkTable();
        const rows = await sql`SELECT "url" FROM "StreamLink" WHERE "id"='esp-live'`;
        liveCache = { at: Date.now(), base: rows[0]?.url?.replace(/\/+$/, "") ?? null };
      }
      return reply({ success: true, url: liveCache.base ? `${liveCache.base}/live.mjpg?cam=${cam}` : null });
    }

    return null;
  };
}
