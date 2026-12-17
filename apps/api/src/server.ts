/**
 * Mush-AI Backend: native Bun.serve + Bun's built-in Postgres client.
 * Connects via DATABASE_URL environment variable or Composer (service.load()).
 * The tables are created automatically on first use.
 */
import { SQL, S3Client } from "bun";

let dbUrl: string | undefined;
// Default 5001 for bare-metal local runs: macOS AirPlay squats 5000.
// Docker (ENV PORT=5000) and Composer (service.port()) override this.
let port = Number(process.env.PORT) || 5001;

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

    // 4. Auth users + sessions (cookie-based login for the dashboard)
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "User" (
        "id"           TEXT PRIMARY KEY,
        "name"         TEXT NOT NULL,
        "email"        TEXT NOT NULL UNIQUE,
        "passwordHash" TEXT NOT NULL,
        "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "Session" (
        "id"        TEXT PRIMARY KEY,
        "userId"    TEXT NOT NULL,
        "tokenHash" TEXT NOT NULL UNIQUE,
        "expiresAt" TIMESTAMPTZ NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await sql.unsafe(`CREATE INDEX IF NOT EXISTS "Session_user_idx" ON "Session" ("userId")`);
    await sql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'Session_userId_fkey'
        ) THEN
          ALTER TABLE "Session"
          ADD CONSTRAINT "Session_userId_fkey"
          FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE;
        END IF;
      END $$;
    `);

    // 5. Live-stream state (pushed by the VIGI video tunnel on the Pi)
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "StreamState" (
        "id"        TEXT PRIMARY KEY,
        "streamUrl" TEXT NOT NULL,
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);

    // 6. On-demand camera snapshot requests (dashboard -> bridge -> ESP32)
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS "SnapshotRequest" (
        "id"          TEXT PRIMARY KEY,
        "camId"       TEXT NOT NULL,
        "status"      TEXT NOT NULL DEFAULT 'pending',
        "createdAt"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        "completedAt" TIMESTAMPTZ
      )`);
    await sql.unsafe(`CREATE INDEX IF NOT EXISTS "SnapshotRequest_cam_idx" ON "SnapshotRequest" ("camId", "createdAt")`);

    // No seeded batches: the dashboard starts empty until the user creates
    // a batch. Remove the legacy synthetic seed row (older versions inserted
    // B2026-01 automatically) only when it has no yield records attached.
    await sql.unsafe(`
      DELETE FROM "Batch" b
      WHERE b."id" = 'b2026-01-default'
        AND NOT EXISTS (SELECT 1 FROM "YieldRecord" y WHERE y."batchId" = b."id")`);
  })().catch((e) => {
    ready = null; // retry on next request
    throw e;
  });
  return ready;
}

function corsHeaders(req?: Request): Record<string, string> {
  const origin = req?.headers.get("origin");
  return {
    // Credentialed requests (session cookie) cannot use a wildcard origin:
    // echo the caller's origin and allow credentials when one is present.
    ...(origin
      ? {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Credentials": "true",
          Vary: "Origin",
        }
      : { "Access-Control-Allow-Origin": "*" }),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
const reply = (data: unknown, status = 200, req?: Request, extraHeaders: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { ...corsHeaders(req), ...extraHeaders } });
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


// ---------- Cookie-based auth (register / login / logout / me) ----------
const SESSION_COOKIE = "mush_ai_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
// Verified against when an email is unknown, so login timing does not
// reveal whether an account exists.
const DUMMY_HASH = await Bun.password.hash(crypto.randomUUID());

type AuthUser = { id: string; name: string; email: string; createdAt: string };
const publicUser = (row: any): AuthUser => ({
  id: row.id,
  name: row.name,
  email: row.email,
  createdAt: row.createdAt,
});

function sessionTokenHash(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}
function newSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function cookieSecure(req: Request): boolean {
  return (
    process.env.COOKIE_SECURE === "true" ||
    req.headers.get("x-forwarded-proto") === "https" ||
    new URL(req.url).protocol === "https:"
  );
}
function sessionCookie(req: Request, token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${cookieSecure(req) ? "; Secure" : ""}`;
}
function getSessionToken(req: Request): string | null {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return decodeURIComponent(rest.join("=") || "");
  }
  return null;
}
async function createSession(userId: string): Promise<string> {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await sql`
    INSERT INTO "Session" ("id", "userId", "tokenHash", "expiresAt")
    VALUES (${crypto.randomUUID()}, ${userId}, ${sessionTokenHash(token)}, ${expiresAt.toISOString()})`;
  return token;
}
async function getSessionUser(req: Request): Promise<AuthUser | null> {
  await ensureTable();
  const token = getSessionToken(req);
  if (!token) return null;
  const rows = await sql`
    SELECT u.* FROM "Session" s
    JOIN "User" u ON u."id" = s."userId"
    WHERE s."tokenHash" = ${sessionTokenHash(token)} AND s."expiresAt" > now()`;
  return rows.length ? publicUser(rows[0]) : null;
}
function isPublicRoute(req: Request, url: URL): boolean {
  return (
    url.pathname === "/health" ||
    url.pathname.startsWith("/api/auth/") ||
    // Edge ingestion + command polling stay unauthenticated (device-facing)
    (req.method === "POST" && url.pathname === "/api/telemetry") ||
    (req.method === "POST" && url.pathname === "/api/stream") ||
    // Bridge-facing snapshot signalling (the Pi bridge has no session cookie)
    (req.method === "GET" && /^\/api\/cameras\/[^/]+\/snapshot\/pending$/.test(url.pathname)) ||
    (req.method === "POST" && /^\/api\/cameras\/[^/]+\/snapshot\/complete$/.test(url.pathname)) ||
    (req.method === "GET" && url.pathname.startsWith("/api/commands/"))
  );
}

Bun.serve({
  port,
  hostname: "0.0.0.0",

  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    if (url.pathname === "/health") return reply({ ok: true }, 200, req);

    try {
      // 0. Auth: register / login / logout / me (sets the session cookie)
      if (req.method === "POST" && url.pathname === "/api/auth/register") {
        const b: any = await req.json().catch(() => ({}));
        const name = String(b.name ?? "").trim();
        const email = String(b.email ?? "").trim().toLowerCase();
        const password = String(b.password ?? "");
        if (name.length < 2) return reply({ success: false, error: "Please enter your full name" }, 400, req);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ success: false, error: "Please enter a valid email address" }, 400, req);
        if (password.length < 8) return reply({ success: false, error: "Password must be at least 8 characters" }, 400, req);
        await ensureTable();
        const existing = await sql`SELECT "id" FROM "User" WHERE "email" = ${email} LIMIT 1`;
        if (existing.length) return reply({ success: false, error: "An account with this email already exists" }, 409, req);
        const passwordHash = await Bun.password.hash(password);
        let rows: any;
        try {
          rows = await sql`
            INSERT INTO "User" ("id", "name", "email", "passwordHash")
            VALUES (${crypto.randomUUID()}, ${name}, ${email}, ${passwordHash})
            RETURNING *`;
        } catch (e: any) {
          if (e?.code === "23505" || String(e?.message ?? e).includes("duplicate")) {
            return reply({ success: false, error: "An account with this email already exists" }, 409, req);
          }
          throw e;
        }
        const user = publicUser(rows[0]);
        const token = await createSession(user.id);
        return reply({ success: true, user }, 201, req, {
          "Set-Cookie": sessionCookie(req, token, SESSION_TTL_MS / 1000),
        });
      }

      if (req.method === "POST" && url.pathname === "/api/auth/login") {
        const b: any = await req.json().catch(() => ({}));
        const email = String(b.email ?? "").trim().toLowerCase();
        const password = String(b.password ?? "");
        if (!email || !password) return reply({ success: false, error: "Email and password are required" }, 400, req);
        await ensureTable();
        const rows = await sql`SELECT * FROM "User" WHERE "email" = ${email} LIMIT 1`;
        const userRow = rows[0];
        const ok = await Bun.password.verify(password, userRow?.passwordHash ?? DUMMY_HASH).catch(() => false);
        if (!userRow || !ok) return reply({ success: false, error: "Invalid email or password" }, 401, req);
        const token = await createSession(userRow.id);
        return reply({ success: true, user: publicUser(userRow) }, 200, req, {
          "Set-Cookie": sessionCookie(req, token, SESSION_TTL_MS / 1000),
        });
      }

      if (req.method === "POST" && url.pathname === "/api/auth/logout") {
        await ensureTable();
        const token = getSessionToken(req);
        if (token) await sql`DELETE FROM "Session" WHERE "tokenHash" = ${sessionTokenHash(token)}`;
        return reply({ success: true }, 200, req, { "Set-Cookie": sessionCookie(req, "", 0) });
      }

      if (req.method === "GET" && url.pathname === "/api/auth/me") {
        const user = await getSessionUser(req);
        if (!user) return reply({ success: false, error: "Not authenticated" }, 401, req);
        return reply({ success: true, user }, 200, req);
      }

      // Dashboard data endpoints require a valid session cookie — unless
      // auth is temporarily disabled (default for now; set AUTH_REQUIRED=true
      // on the API to re-enable protection). Auth endpoints above stay
      // functional either way, so accounts can still be created/used.
      const authRequired = process.env.AUTH_REQUIRED === "true";
      if (authRequired && url.pathname.startsWith("/api/") && !isPublicRoute(req, url)) {
        const user = await getSessionUser(req);
        if (!user) return reply({ success: false, error: "Not authenticated" }, 401, req);
      }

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
    .filter((o: any) => /\.(jpe?g)$/i.test(o.key))
    .sort((a: any, b: any) => +new Date(b.lastModified) - +new Date(a.lastModified))
    .slice(0, 60)
    .map((o: any) => {
      // Keys look like esp-captures/<date>/<node>/<camId>/<boot>/<file>.jpg
      // (older bridge layout: esp-captures/<node>/<camId>/<file>.jpg).
      // The camera label is the cam* segment wherever it sits in the key.
      const parts = o.key.split("/").filter(Boolean);
      const camIdx = parts.findIndex((part: string) => /^cam[-_ ]?\d+/i.test(part));
      const cam = camIdx >= 0 ? parts[camIdx] : parts[2] ?? "cam";
      const node = camIdx > 0 ? parts[camIdx - 1] : parts[1] ?? "";
      return {
        key: o.key,
        cam,
        node,
        takenAt: new Date(o.lastModified).toISOString(),
        url: s3.presign(o.key, { expiresIn: 3600 }),
      };
    });
  return reply({ success: true, captures });
}

// Live VIGI stream URL, pushed by edge/video-tunnel (start-stream.sh).
// POST is device-facing (public route above); if BACKEND_API_SECRET is set
// on the API, the tunnel must send the same Bearer token.
if (req.method === "POST" && url.pathname === "/api/stream") {
  const expectedSecret = process.env.BACKEND_API_SECRET;
  if (expectedSecret) {
    const auth = req.headers.get("authorization") ?? "";
    const provided = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (sessionTokenHash(provided) !== sessionTokenHash(expectedSecret)) {
      return reply({ success: false, error: "Unauthorized" }, 401, req);
    }
  }
  const b: any = await req.json().catch(() => ({}));
  const streamUrl = String(b.streamUrl ?? "").trim();
  if (!streamUrl.startsWith("https://") || streamUrl.length > 2048) {
    return reply({ success: false, error: "streamUrl must be an https URL" }, 400, req);
  }
  await ensureTable();
  const rows = await sql`
    INSERT INTO "StreamState" ("id", "streamUrl")
    VALUES ('default', ${streamUrl})
    ON CONFLICT ("id") DO UPDATE SET "streamUrl" = EXCLUDED."streamUrl", "updatedAt" = now()
    RETURNING *`;
  return reply({ success: true, streamUrl: rows[0].streamUrl, updatedAt: rows[0].updatedAt }, 200, req);
}

// On-demand snapshots: dashboard creates a request, the Pi bridge polls
// /pending when a camera uploads, tells the ESP32 to take one more frame
// (X-Take-Snapshot response header), then POSTs /complete on its next upload.
// ESP32 cameras deep-sleep 30 min between wakes, so a request is fulfilled
// on the camera's next wake/upload; pending requests expire after 2 hours.
const SNAPSHOT_TTL_MS = 2 * 60 * 60 * 1000;
const snapshotMatch = url.pathname.match(/^\/api\/cameras\/([^/]+)\/snapshot(?:\/(pending|complete))?$/);
if (snapshotMatch) {
  const camId = decodeURIComponent(snapshotMatch[1]);
  const action = snapshotMatch[2];
  if (!/^cam[-_ ]?\d+$/i.test(camId) || camId.length > 32) {
    return reply({ success: false, error: "Invalid camera id" }, 400, req);
  }
  await ensureTable();

  if (req.method === "POST" && !action) {
    const existing = await sql`
      SELECT * FROM "SnapshotRequest"
      WHERE "camId" = ${camId} AND "status" IN ('pending', 'signaled')
      ORDER BY "createdAt" DESC LIMIT 1`;
    if (existing.length) {
      return reply({ success: true, request: existing[0], alreadyPending: true }, 202, req);
    }
    const rows = await sql`
      INSERT INTO "SnapshotRequest" ("id", "camId") VALUES (${crypto.randomUUID()}, ${camId})
      RETURNING *`;
    return reply({ success: true, request: rows[0] }, 202, req);
  }

  if (req.method === "GET" && action === "pending") {
    const rows = await sql`
      SELECT * FROM "SnapshotRequest"
      WHERE "camId" = ${camId} AND "status" = 'pending'
        AND "createdAt" > now() - (${SNAPSHOT_TTL_MS} || ' milliseconds')::interval
      ORDER BY "createdAt" ASC LIMIT 1`;
    if (!rows.length) return reply({ success: true, pending: false }, 200, req);
    const updated = await sql`
      UPDATE "SnapshotRequest" SET "status" = 'signaled'
      WHERE "id" = ${rows[0].id} RETURNING *`;
    return reply({ success: true, pending: true, request: updated[0] }, 200, req);
  }

  if (req.method === "POST" && action === "complete") {
    const b: any = await req.json().catch(() => ({}));
    const requestId = String(b.requestId ?? "");
    if (!requestId) return reply({ success: false, error: "requestId is required" }, 400, req);
    const rows = await sql`
      UPDATE "SnapshotRequest" SET "status" = 'completed', "completedAt" = now()
      WHERE "id" = ${requestId} AND "camId" = ${camId} AND "status" = 'signaled'
      RETURNING *`;
    if (!rows.length) {
      const existing = await sql`SELECT * FROM "SnapshotRequest" WHERE "id" = ${requestId} LIMIT 1`;
      if (!existing.length) return reply({ success: false, error: "Snapshot request not found" }, 404, req);
      return reply({ success: true, request: existing[0] }, 200, req);
    }
    return reply({ success: true, request: rows[0] }, 200, req);
  }

  if (req.method === "GET" && !action) {
    const rows = await sql`
      SELECT * FROM "SnapshotRequest" WHERE "camId" = ${camId}
      ORDER BY "createdAt" DESC LIMIT 1`;
    if (!rows.length) return reply({ success: true, request: null }, 200, req);
    const request = { ...rows[0] };
    if (
      (request.status === "pending" || request.status === "signaled") &&
      Date.now() - +new Date(request.createdAt) > SNAPSHOT_TTL_MS
    ) {
      request.status = "expired";
    }
    return reply({ success: true, request }, 200, req);
  }
}

if (req.method === "GET" && url.pathname === "/api/stream") {
  await ensureTable();
  const rows = await sql`SELECT * FROM "StreamState" WHERE "id" = 'default' LIMIT 1`;
  return reply(
    { success: true, streamUrl: rows[0]?.streamUrl ?? null, updatedAt: rows[0]?.updatedAt ?? null },
    200,
    req,
  );
}

      return new Response("Not Found", { status: 404, headers: corsHeaders(req) });
    } catch (error) {
      console.error(error);
      return reply({ success: false, error: String(error) }, 500, req);
    }
  },
});

console.log(`Mush-AI Backend running on port ${port}`);
