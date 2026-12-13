/**
 * Mush-AI Backend: native Bun.serve + Bun's built-in Postgres client.
 * Connects via DATABASE_URL environment variable or Composer (service.load()).
 * The tables are created automatically on first use.
 */

import { SQL, S3Client } from "bun";
import { makeCameraRoutes } from "./cameras.ts";
import { makeTelemetryRoutes } from "./telemetry.ts";
const STREAM_SECRET = process.env.STREAM_API_SECRET;


let dbUrl: string | undefined;
let port = Number(process.env.PORT) || 5000;

// 1. Try Prisma Composer first (used automatically in Prisma Cloud deploys)
try {
  const { default: service } = await import("./service.ts");
  const loaded = service.load();
  if (loaded?.db?.url) dbUrl = loaded.db.url;
  if (typeof service.port === "function") port = service.port();
} catch {
  // Running locally or outside Prisma Composer
}

// 2. Fallback to .env DATABASE_URL (for local laptop / Docker testing)
if (!dbUrl) {
  dbUrl = process.env.DATABASE_URL;
}

if (!dbUrl) {
  console.error("FATAL: DATABASE_URL is not defined in environment or Composer service.");
  process.exit(1);
}

const sql = new SQL({ url: dbUrl, max: 10, idleTimeout: 10, prepare: false });

let ready: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  ready ??= (async () => {
    // 1. Sensor telemetry stream table
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "SensorLog" (
        "id"          TEXT PRIMARY KEY,
        "deviceId"    TEXT NOT NULL DEFAULT 'pie-node-01',
        "co2"         DOUBLE PRECISION NOT NULL,
        "temperature" DOUBLE PRECISION NOT NULL,
        "humidity"    DOUBLE PRECISION NOT NULL,
        "moisture"    DOUBLE PRECISION NOT NULL,
        "light"       DOUBLE PRECISION NOT NULL,
        "timestamp"   TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await sql.unsafe(`CREATE INDEX IF NOT EXISTS "SensorLog_timestamp_idx" ON "SensorLog" ("timestamp")`);
    await sql.unsafe(`CREATE INDEX IF NOT EXISTS "SensorLog_device_ts_idx" ON "SensorLog" ("deviceId", "timestamp")`);

	// Video stream
        await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "StreamLink" (
        "id"        TEXT PRIMARY KEY,
        "url"       TEXT NOT NULL,
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);


  })().catch((e) => {
    ready = null; // retry on next request
    throw e;
  });
  return ready;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: CORS_HEADERS });
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const s3 = process.env.S3_BUCKET
  ? new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      bucket: process.env.S3_BUCKET,
      region: process.env.S3_REGION ?? "auto",
    })
  : null;


const cameraRoutes = makeCameraRoutes(sql, s3, reply, STREAM_SECRET);
const telemetryRoutes = makeTelemetryRoutes(sql, reply, ensureTable, STREAM_SECRET);

Bun.serve({
  port,
  hostname: "0.0.0.0",

  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (url.pathname === "/health") return reply({ ok: true });

    try {
      const telRes = await telemetryRoutes(req, url);
      if (telRes) return telRes;

      // 6. Optional command queue polling for edge node relays
      if (req.method === "GET" && url.pathname.startsWith("/api/commands/")) {
        return reply({ success: true, commands: [] });
      }


            // 7. Camera photos, sorted by the folders the Pi puts them in
      if (req.method === "GET" && url.pathname === "/api/captures") {
        if (!s3) return reply({ success: false, error: "S3 not configured" }, 503);

        const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "3", 10), 1), 14);
        const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "24", 10), 1), 100);
        const wantCam = url.searchParams.get("cam");
        const wantMode = url.searchParams.get("mode"); // manual | auto | boot

        // one folder per day, newest days only (Nairobi dates, YYYY-MM-DD)
        const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" });
        const dates = Array.from({ length: days }, (_, i) => fmt.format(new Date(Date.now() - i * 86400000)));

        const lists: any[] = await Promise.all(
          dates.map((d) => s3.list({ prefix: `esp-captures/${d}/`, maxKeys: 1000 }))
        );

        const captures = lists
          .flatMap((r) => r.contents ?? [])
          .filter((o: any) => o.key.endsWith(".jpg"))
          .map((o: any) => {
            const [, date, node, cam, mode] = o.key.split("/");
            return {
              key: o.key, date, node, cam, mode,
              takenAt: new Date(o.lastModified).toISOString(),
              url: s3.presign(o.key, { expiresIn: 3600 }),
            };
          })
          .filter((c: any) => (!wantCam || c.cam === wantCam) && (!wantMode || c.mode === wantMode))
          .sort((a: any, b: any) => +new Date(b.takenAt) - +new Date(a.takenAt))
          .slice(0, limit);

        return reply({ success: true, captures });
      }
            // 8. Live camera stream link (Pi pushes it, dashboard reads it)
      if (url.pathname === "/api/stream") {
        await ensureTable();

        if (req.method === "GET") {
          const rows = await sql`SELECT "url","updatedAt" FROM "StreamLink" WHERE "id" = 'vigi'`;
          return reply({ success: true, stream: rows[0] ?? null });
        }

        if (req.method === "POST") {
          if (!STREAM_SECRET || req.headers.get("authorization") !== `Bearer ${STREAM_SECRET}`) {
            return reply({ success: false, error: "unauthorized" }, 401);
          }
          const b: any = await req.json();
          if (typeof b.streamUrl !== "string" || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\//.test(b.streamUrl)) {
            return reply({ success: false, error: "streamUrl must be a trycloudflare https link" }, 400);
          }
          await sql`
            INSERT INTO "StreamLink" ("id","url") VALUES ('vigi', ${b.streamUrl})
            ON CONFLICT ("id") DO UPDATE SET "url" = EXCLUDED."url", "updatedAt" = now()`;
          return reply({ success: true });
        }
      }

      const camRes = await cameraRoutes(req, url);
      if (camRes) return camRes;

      return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    } catch (error) {
      console.error(error);
      return reply({ success: false, error: String(error) }, 500);
    }
  },
});

console.log(`Mush-AI Backend running on port ${port}`);
