/** Camera routes: folders per camera, photos, orders from the dashboard, sync with the Pi. */
const PREFIX = "esp-captures";
const ACTIONS = ["snap", "stream", "stop", "record"];

export function makeCameraRoutes(sql: any, s3: any, reply: (d: unknown, s?: number) => Response, secret?: string) {
  let ready: Promise<void> | null = null;
  const ensure = () => {
    ready ??= (async () => {
      await sql.unsafe(`CREATE TABLE IF NOT EXISTS "CameraOrder" (
        "id" TEXT PRIMARY KEY, "cam" TEXT NOT NULL, "action" TEXT NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(), "claimedAt" TIMESTAMPTZ)`);
      await sql.unsafe(`CREATE TABLE IF NOT EXISTS "CameraStatus" (
        "cam" TEXT PRIMARY KEY, "mode" TEXT NOT NULL DEFAULT 'idle',
        "ageSec" DOUBLE PRECISION, "lastSeen" TIMESTAMPTZ NOT NULL DEFAULT now())`);
      await sql.unsafe(`CREATE TABLE IF NOT EXISTS "StreamLink" (
        "id" TEXT PRIMARY KEY, "url" TEXT NOT NULL, "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now())`);
    })().catch((e) => { ready = null; throw e; });
    return ready;
  };

  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" });
  const lastDays = (n: number) => Array.from({ length: n }, (_, i) => dayFmt.format(new Date(Date.now() - i * 86400000)));

  async function listPhotos(days: number) {
    if (!s3) return [];
    const lists: any[] = await Promise.all(lastDays(days).map((d) => s3.list({ prefix: `${PREFIX}/${d}/`, maxKeys: 1000 })));
    return lists.flatMap((r) => r.contents ?? [])
      .filter((o: any) => o.key.endsWith(".jpg") || o.key.endsWith(".mp4"))
      .map((o: any) => {
        const [, date, node, cam, mode] = o.key.split("/");
        const [hh, mm, ss] = (o.key.split("/").pop() ?? "").split("_")[0].split("-");
        const t = new Date(`${date}T${hh}:${mm}:${ss}+03:00`);   // file name holds Nairobi time
        const takenAt = (isNaN(t.getTime()) ? new Date(o.lastModified) : t).toISOString();
        return { key: o.key, date, node, cam, mode, kind: o.key.endsWith(".mp4") ? "video" : "photo", takenAt };
      });
  }

  let cache: { at: number; photos: any[] } | null = null;   // 20 s memo for the folder list
  async function recentPhotos() {
    if (!cache || Date.now() - cache.at > 20000) cache = { at: Date.now(), photos: await listPhotos(7) };
    return cache.photos;
  }

  const withUrl = (p: any) => ({ ...p, url: s3.presign(p.key, { expiresIn: 3600 }) });

  function statusOf(row: any) {
    if (!row) return { online: false, mode: "offline", camAge: null };
    const since = (Date.now() - new Date(row.lastSeen).getTime()) / 1000;
    const online = since < 15 && row.ageSec != null && row.ageSec + since < 20;
    return { online, mode: online ? row.mode : "offline", camAge: row.ageSec };
  }

  const authed = (req: Request) => !!secret && req.headers.get("authorization") === `Bearer ${secret}`;

  return async function handle(req: Request, url: URL): Promise<Response | null> {
    const p = url.pathname;
    if (!p.startsWith("/api/cameras") && !p.startsWith("/api/pi/")) return null;
    await ensure();

    // Pi -> backend: "these cameras are alive; any orders?"
    if (req.method === "POST" && p === "/api/pi/sync") {
      if (!authed(req)) return reply({ success: false, error: "unauthorized" }, 401);
      const b: any = await req.json();
      for (const c of Array.isArray(b.cams) ? b.cams : []) {
        if (typeof c.cam !== "string") continue;
        await sql`INSERT INTO "CameraStatus" ("cam","mode","ageSec","lastSeen")
          VALUES (${c.cam}, ${String(c.mode ?? "idle")}, ${typeof c.age === "number" ? c.age : null}, now())
          ON CONFLICT ("cam") DO UPDATE SET "mode"=EXCLUDED."mode","ageSec"=EXCLUDED."ageSec","lastSeen"=now()`;
      }
      const orders = await sql`UPDATE "CameraOrder" SET "claimedAt" = now()
        WHERE "claimedAt" IS NULL AND "createdAt" > now() - interval '2 minutes'
        RETURNING "cam","action","createdAt"`;
      orders.sort((a: any, b: any) => +new Date(a.createdAt) - +new Date(b.createdAt));
      if (Math.random() < 0.01) await sql`DELETE FROM "CameraOrder" WHERE "createdAt" < now() - interval '1 day'`;
      return reply({ success: true, orders: orders.map((o: any) => ({ cam: o.cam, action: o.action })) });
    }

    // Pi -> backend: public address of the Pi's live picture (from cloudflared)
    if (req.method === "POST" && p === "/api/pi/live-link") {
      if (!authed(req)) return reply({ success: false, error: "unauthorized" }, 401);
      const b: any = await req.json();
      if (typeof b.streamUrl !== "string" || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/?$/.test(b.streamUrl))
        return reply({ success: false, error: "streamUrl must be a trycloudflare https link" }, 400);
      await sql`INSERT INTO "StreamLink" ("id","url") VALUES ('esp-live', ${b.streamUrl})
        ON CONFLICT ("id") DO UPDATE SET "url"=EXCLUDED."url","updatedAt"=now()`;
      return reply({ success: true });
    }

    // Dashboard: list of camera folders
    if (req.method === "GET" && p === "/api/cameras") {
      const photos = await recentPhotos();
      const byCam = new Map<string, any>();
      for (const ph of photos.filter((x: any) => x.kind === "photo")) {
        const c = byCam.get(ph.cam) ?? { cam: ph.cam, node: ph.node, count: 0, latest: null };
        c.count++;
        if (!c.latest || ph.takenAt > c.latest.takenAt) c.latest = ph;
        byCam.set(ph.cam, c);
      }
      const rows = await sql`SELECT * FROM "CameraStatus"`;
      const statusByCam = new Map<string, any>(rows.map((r: any) => [r.cam, r]));
      for (const r of rows) if (!byCam.has(r.cam)) byCam.set(r.cam, { cam: r.cam, node: null, count: 0, latest: null });
      const cameras = [...byCam.values()]
        .map((c) => ({ ...c, ...statusOf(statusByCam.get(c.cam)), latest: c.latest && withUrl(c.latest) }))
        .sort((a, b) => a.cam.localeCompare(b.cam));
      return reply({ success: true, cameras });
    }

    const m = p.match(/^\/api\/cameras\/([\w:-]{1,64})\/(command|state|photos|videos|live)$/);
    if (!m) return null;
    const [, cam, what] = m;

    if (req.method === "POST" && what === "command") {
      const b: any = await req.json();
      if (!ACTIONS.includes(b.action)) return reply({ success: false, error: "action must be snap|stream|stop" }, 400);
      const dup = await sql`SELECT 1 FROM "CameraOrder" WHERE "cam"=${cam} AND "action"=${b.action}
        AND "claimedAt" IS NULL AND "createdAt" > now() - interval '5 seconds' LIMIT 1`;
      if (dup.length === 0)
        await sql`INSERT INTO "CameraOrder" ("id","cam","action") VALUES (${crypto.randomUUID()}, ${cam}, ${b.action})`;
      return reply({ success: true }, 201);
    }

    if (req.method === "GET" && what === "state") {
      const rows = await sql`SELECT * FROM "CameraStatus" WHERE "cam"=${cam}`;
      const pend = await sql`SELECT count(*)::int AS n FROM "CameraOrder" WHERE "cam"=${cam}
        AND "claimedAt" IS NULL AND "createdAt" > now() - interval '2 minutes'`;
      return reply({ success: true, cam, ...statusOf(rows[0]), pending: Number(pend[0]?.n ?? 0) });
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
      const rows = await sql`SELECT "url" FROM "StreamLink" WHERE "id"='esp-live'`;
      const base = rows[0]?.url?.replace(/\/+$/, "");
      return reply({ success: true, url: base ? `${base}/live.mjpg?cam=${cam}` : null });
    }

    return null;
  };
}
