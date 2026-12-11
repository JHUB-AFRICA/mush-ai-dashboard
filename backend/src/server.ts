/**
 * Mush-AI Backend: native Bun.serve + Bun's built-in Postgres client.
 * Connects via DATABASE_URL environment variable or Composer (service.load()).
 * The tables are created automatically on first use.
 */

import { SQL, S3Client } from "bun";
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

    // 2. Cultivation Batches table
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "Batch" (
        "id"                   TEXT PRIMARY KEY,
        "code"                 TEXT UNIQUE NOT NULL,
        "strain"               TEXT NOT NULL,
        "substrateComposition" TEXT,
        "substrateDryWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 12.0,
        "substrateMoisturePct" DOUBLE PRECISION NOT NULL DEFAULT 62.0,
        "inoculationDate"      TIMESTAMPTZ NOT NULL DEFAULT now(),
        "currentStage"         TEXT NOT NULL DEFAULT 'Pinning',
        "status"               TEXT NOT NULL DEFAULT 'active',
        "createdAt"            TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);

    // 3. Harvest Yield Records table with Foreign Key to Batch
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "YieldRecord" (
        "id"            TEXT PRIMARY KEY,
        "batchId"       TEXT NOT NULL,
        "flushNumber"   INT NOT NULL,
        "harvestDate"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        "freshWeightKg" DOUBLE PRECISION NOT NULL
      )`);
    await sql.unsafe(`CREATE INDEX IF NOT EXISTS "YieldRecord_batch_idx" ON "YieldRecord" ("batchId")`);

    // Ensure foreign key constraint exists safely
    await sql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'YieldRecord_batchId_fkey'
        ) THEN
          ALTER TABLE "YieldRecord"
          ADD CONSTRAINT "YieldRecord_batchId_fkey"
          FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE CASCADE;
        END IF;
      END $$;
    `);
	// Video stream
        await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "StreamLink" (
        "id"        TEXT PRIMARY KEY,
        "url"       TEXT NOT NULL,
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);


    // Seed initial batch B2026-01 (Nov 2) if database is currently empty
    await sql.unsafe(`
      INSERT INTO "Batch" ("id", "code", "strain", "substrateComposition", "substrateDryWeightKg", "substrateMoisturePct", "inoculationDate", "currentStage", "status")
      VALUES (
        'b2026-01-default',
        'B2026-01',
        'Oyster PoHu',
        '70% wheat straw, 30% sawdust',
        12.0,
        62.0,
        '2026-11-02 08:00:00+00',
        'Pinning',
        'active'
      )
      ON CONFLICT ("code") DO NOTHING;
    `);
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


Bun.serve({
  port,
  hostname: "0.0.0.0",

  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (url.pathname === "/health") return reply({ ok: true });

    try {
      // 1. Telemetry ingestion from Raspberry Pi
      if (req.method === "POST" && url.pathname === "/api/telemetry") {
        const b: any = await req.json();
        if (![b.co2, b.temperature, b.humidity, b.moisture, b.light].every(isNum)) {
          return reply({ success: false, error: "co2, temperature, humidity, moisture and light must be numbers" }, 400);
        }
        await ensureTable();

        // Sensor scaling / normalization:
        // If raw ADC (0-1023) is sent for moisture (e.g. 972), scale it to a percentage (0-100%)
        let moisture = Number(b.moisture);
        if (moisture > 100) {
          moisture = Math.min(100, Math.max(0, Math.round((moisture / 1023) * 100 * 10) / 10));
        }

        const rows = await sql`
          INSERT INTO "SensorLog" ("id","deviceId","co2","temperature","humidity","moisture","light")
          VALUES (${crypto.randomUUID()}, ${b.deviceId ?? "pie-node-01"}, ${b.co2}, ${b.temperature}, ${b.humidity}, ${moisture}, ${b.light})
          RETURNING *`;
        return reply({ success: true, data: rows[0] }, 201);
      }

      // 2. Latest telemetry reading + real hardware heartbeat
      if (req.method === "GET" && url.pathname === "/api/status") {
        await ensureTable();
        const rows = await sql`SELECT * FROM "SensorLog" ORDER BY "timestamp" DESC LIMIT 1`;
        let latest: any = rows[0] ?? null;

        // If latest reading was a sensor dropout (temp = 0 and humidity = 0), fetch the most recent valid climate reading
        if (latest && latest.temperature === 0 && latest.humidity === 0) {
          const valid = await sql`
            SELECT * FROM "SensorLog"
            WHERE "temperature" > 0 AND "humidity" > 0
            ORDER BY "timestamp" DESC LIMIT 1`;
          if (valid.length > 0) {
            latest = {
              ...valid[0],
              timestamp: latest.timestamp, // maintain heartbeat freshness
              dropoutFiltered: true,
            };
          }
        }

        const now = Date.now();
        const ageSeconds = latest ? Math.floor((now - new Date(latest.timestamp).getTime()) / 1000) : null;
        // The edge node pushes every 5s; consider it live if received within 30s
        const isLive = ageSeconds !== null && ageSeconds < 30;

        return reply({
          success: true,
          telemetry: latest,
          health: {
            isLive,
            ageSeconds,
            rpiStatus: isLive ? "connected" : "offline",
            arduinoStatus: isLive ? "streaming" : "offline",
          },
        });
      }

      // 3. Historical telemetry for charts & CSV export
      if (req.method === "GET" && url.pathname === "/api/telemetry/history") {
        await ensureTable();
        const limitParam = parseInt(url.searchParams.get("limit") || "300", 10);
        const limit = Math.min(Math.max(limitParam, 1), 1000);
        const hoursParam = parseFloat(url.searchParams.get("hours") || "24");

        // Exclude 0/0 dropout anomalies from historical trend line charts
        let rows = await sql`
          SELECT * FROM "SensorLog"
          WHERE "timestamp" >= now() - (${hoursParam} || ' hours')::INTERVAL
            AND NOT ("temperature" = 0 AND "humidity" = 0)
          ORDER BY "timestamp" ASC
          LIMIT ${limit}
        `;

        if (rows.length === 0) {
          const fallback = await sql`
            SELECT * FROM "SensorLog"
            WHERE NOT ("temperature" = 0 AND "humidity" = 0)
            ORDER BY "timestamp" DESC
            LIMIT ${limit}
          `;
          rows = fallback.reverse();
        }

        return reply({ success: true, history: rows });
      }

      // 4. Batch Management
      if (req.method === "GET" && url.pathname === "/api/batches") {
        await ensureTable();
        const batches = await sql`SELECT * FROM "Batch" ORDER BY "createdAt" DESC`;
        const yields = await sql`SELECT * FROM "YieldRecord" ORDER BY "harvestDate" ASC`;

        const yieldsByBatch = yields.reduce((acc: any, y: any) => {
          (acc[y.batchId] = acc[y.batchId] || []).push(y);
          return acc;
        }, {});

        const result = batches.map((b: any) => ({
          ...b,
          yields: yieldsByBatch[b.id] || [],
        }));

        return reply({ success: true, batches: result });
      }

      if (req.method === "POST" && url.pathname === "/api/batches") {
        await ensureTable();
        const b: any = await req.json();
        const id = crypto.randomUUID();
        const code = b.code || `B${new Date().getFullYear()}-${String(Math.floor(Math.random() * 90) + 10)}`;
        const strain = b.strain || "Oyster PoHu";
        const substrateComposition = b.substrateComposition || "70% wheat straw, 30% sawdust";
        const substrateDryWeightKg = Number(b.substrateDryWeightKg) || 12.0;
        const substrateMoisturePct = Number(b.substrateMoisturePct) || 62.0;
        const currentStage = b.currentStage || "Pinning";

        const rows = await sql`
          INSERT INTO "Batch" ("id", "code", "strain", "substrateComposition", "substrateDryWeightKg", "substrateMoisturePct", "currentStage")
          VALUES (${id}, ${code}, ${strain}, ${substrateComposition}, ${substrateDryWeightKg}, ${substrateMoisturePct}, ${currentStage})
          RETURNING *`;

        return reply({ success: true, batch: rows[0] }, 201);
      }

      // 5. Harvest Yield Logging
      if (req.method === "POST" && url.pathname === "/api/yields") {
        await ensureTable();
        const y: any = await req.json();
        if (!y.batchId || !isNum(Number(y.freshWeightKg))) {
          return reply({ success: false, error: "batchId and freshWeightKg required" }, 400);
        }

        // Verify the batch exists before inserting yield record
        const checkBatch = await sql`SELECT id FROM "Batch" WHERE id = ${y.batchId} LIMIT 1`;
        if (checkBatch.length === 0) {
          return reply({ success: false, error: `Referenced batchId '${y.batchId}' does not exist` }, 404);
        }

        const id = crypto.randomUUID();
        const flushNumber = Number(y.flushNumber) || 1;
        const freshWeightKg = Number(y.freshWeightKg);

        const rows = await sql`
          INSERT INTO "YieldRecord" ("id", "batchId", "flushNumber", "freshWeightKg")
          VALUES (${id}, ${y.batchId}, ${flushNumber}, ${freshWeightKg})
          RETURNING *`;

        return reply({ success: true, yield: rows[0] }, 201);
      }

      // 6. Optional command queue polling for edge node relays
      if (req.method === "GET" && url.pathname.startsWith("/api/commands/")) {
        return reply({ success: true, commands: [] });
      }


      // 7. Latest camera photos from the bucket
if (req.method === "GET" && url.pathname === "/api/captures") {
  if (!s3) return reply({ success: false, error: "S3 not configured" }, 503);
  const res: any = await s3.list({ prefix: "esp-captures/", maxKeys: 1000 });
  const captures = (res.contents ?? [])
    .filter((o: any) => o.key.endsWith(".jpg"))
    .sort((a: any, b: any) => +new Date(b.lastModified) - +new Date(a.lastModified))
    .slice(0, 12)
    .map((o: any) => ({
      key: o.key,
      cam: o.key.split("/")[2] ?? "cam",
      takenAt: new Date(o.lastModified).toISOString(),
      url: s3.presign(o.key, { expiresIn: 3600 }),
    }));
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

      return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    } catch (error) {
      console.error(error);
      return reply({ success: false, error: String(error) }, 500);
    }
  },
});

console.log(`Mush-AI Backend running on port ${port}`);
