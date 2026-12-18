/**
 * Telemetry routes with in-memory buffering & caching to keep Postgres quiet:
 * - Live 5s readings are answered from memory (`GET /api/status`) and flushed to Postgres in batches.
 * - Offline catch-up readings (`POST /api/telemetry/batch`) preserve original Pi timestamps.
 * - Chart history (`GET /api/telemetry/history`) is cached briefly in memory.
 */
import { timingSafeEqual } from "node:crypto";

type ReplyFn = (data: unknown, status?: number, req?: Request, extraHeaders?: Record<string, string>) => Response;

function secretMatches(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = new Bun.CryptoHasher("sha256").update(provided).digest();
  const b = new Bun.CryptoHasher("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function scaleMoisture(raw: number): number {
  let moisture = Number(raw);
  if (moisture > 100) {
    moisture = Math.min(100, Math.max(0, Math.round((moisture / 1023) * 100 * 10) / 10));
  }
  return moisture;
}

export function makeTelemetryRoutes(
  sql: any,
  reply: ReplyFn,
  ensureTable: () => Promise<void>,
  deviceSecret: string,
) {
  const FLUSH_MS = Math.max(1, Number(process.env.TELEMETRY_FLUSH_SECONDS) || 60) * 1000;
  const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

  let buffer: any[] = [];
  let latest: any = null;
  let lastValid: any = null;
  let loading: Promise<void> | null = null;
  const historyCache = new Map<string, { at: number; rows: any[] }>();

  const loadOnce = () => {
    loading ??= (async () => {
      await ensureTable();
      const rows = await sql`SELECT * FROM "SensorLog" ORDER BY "timestamp" DESC LIMIT 1`;
      if (!latest) latest = rows[0] ?? null;
      if (!lastValid) {
        if (latest && !(latest.temperature === 0 && latest.humidity === 0)) {
          lastValid = latest;
        } else {
          const valid = await sql`
            SELECT * FROM "SensorLog"
            WHERE "temperature" > 0 AND "humidity" > 0
            ORDER BY "timestamp" DESC LIMIT 1`;
          lastValid = valid[0] ?? null;
        }
      }
    })().catch((e) => {
      loading = null;
      throw e;
    });
    return loading;
  };

  async function insertSensorBatch(rows: any[]): Promise<void> {
    if (rows.length === 0) return;
    await ensureTable();
    const params: any[] = [];
    const tuples = rows.map((r, i) => {
      params.push(
        r.id,
        r.deviceId,
        r.co2,
        r.temperature,
        r.humidity,
        r.moisture,
        r.light,
        r.timestamp.toISOString(),
      );
      const o = i * 8;
      return "(" + Array.from({ length: 8 }, (_, k) => "$" + (o + k + 1)).join(",") + ")";
    });
    await sql.unsafe(
      `INSERT INTO "SensorLog" ("id","deviceId","co2","temperature","humidity","moisture","light","timestamp")
       VALUES ${tuples.join(",")}
       ON CONFLICT ("id") DO NOTHING`,
      params,
    );
    historyCache.clear();
  }

  async function flush() {
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    try {
      await insertSensorBatch(batch);
    } catch (e) {
      console.error("telemetry flush failed, keeping readings:", e);
      buffer = batch.concat(buffer).slice(-2000);
    }
  }

  const flushTimer = setInterval(() => {
    void flush();
  }, FLUSH_MS);
  // Allow clean exit if nothing else keeps the loop alive
  if (typeof (flushTimer as any).unref === "function") (flushTimer as any).unref();

  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      void flush().finally(() => process.exit(0));
    });
  }

  return async function handleTelemetry(req: Request, url: URL): Promise<Response | null> {
    const p = url.pathname;

    // 1. Live telemetry ingestion from Raspberry Pi (buffered in memory, flushed periodically)
    if (req.method === "POST" && p === "/api/telemetry") {
      const b: any = await req.json();
      if (![b.co2, b.temperature, b.humidity, b.moisture, b.light].every(isNum)) {
        return reply({ success: false, error: "co2, temperature, humidity, moisture and light must be numbers" }, 400, req);
      }
      const reading = {
        id: typeof b.id === "string" && /^[\w-]{8,64}$/.test(b.id) ? b.id : crypto.randomUUID(),
        deviceId: b.deviceId ?? "pie-node-01",
        co2: b.co2,
        temperature: b.temperature,
        humidity: b.humidity,
        moisture: scaleMoisture(b.moisture),
        light: b.light,
        timestamp: new Date(),
      };
      buffer.push(reading);
      latest = reading;
      if (reading.temperature > 0 && reading.humidity > 0) lastValid = reading;
      if (buffer.length >= 500) void flush();
      return reply({ success: true, data: reading }, 201, req);
    }

    // 1b. Pi store-and-forward batch upload (readings saved offline with original timestamps)
    if (req.method === "POST" && p === "/api/telemetry/batch") {
      const auth = req.headers.get("authorization") ?? "";
      const provided = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!secretMatches(provided, deviceSecret)) {
        return reply({ success: false, error: "Unauthorized" }, 401, req);
      }
      const b: any = await req.json().catch(() => ({}));
      const rows: any[] = [];
      for (const r of (Array.isArray(b.readings) ? b.readings : []).slice(0, 1000)) {
        if (![r.co2, r.temperature, r.humidity, r.moisture, r.light].every(isNum)) continue;
        const t = new Date(r.timestamp);
        if (isNaN(t.getTime()) || t.getTime() > Date.now() + 5 * 60_000) continue;
        rows.push({
          id: typeof r.id === "string" && /^[\w-]{8,64}$/.test(r.id) ? r.id : crypto.randomUUID(),
          deviceId: r.deviceId ?? "pie-node-01",
          co2: r.co2,
          temperature: r.temperature,
          humidity: r.humidity,
          moisture: scaleMoisture(r.moisture),
          light: r.light,
          timestamp: t,
        });
      }
      await insertSensorBatch(rows);
      return reply({ success: true, received: rows.length }, 200, req);
    }

    // 2. Latest telemetry reading + hardware heartbeat (memory-first)
    if (req.method === "GET" && p === "/api/status") {
      await loadOnce();
      let shown = latest;
      if (latest && latest.temperature === 0 && latest.humidity === 0 && lastValid) {
        shown = {
          ...lastValid,
          timestamp: latest.timestamp,
          dropoutFiltered: true,
        };
      }
      const ageSeconds = latest ? Math.floor((Date.now() - new Date(latest.timestamp).getTime()) / 1000) : null;
      const isLive = ageSeconds !== null && ageSeconds < 30;
      return reply(
        {
          success: true,
          telemetry: shown,
          health: {
            isLive,
            ageSeconds,
            rpiStatus: isLive ? "connected" : "offline",
            arduinoStatus: isLive ? "streaming" : "offline",
          },
        },
        200,
        req,
      );
    }

    // 3. Historical telemetry for charts & CSV export (cached 60s)
    if (req.method === "GET" && p === "/api/telemetry/history") {
      const limitParam = parseInt(url.searchParams.get("limit") || "300", 10);
      const limit = Math.min(Math.max(Number.isFinite(limitParam) ? limitParam : 300, 1), 1000);
      const hoursParsed = parseFloat(url.searchParams.get("hours") || "24");
      const hoursParam = Number.isFinite(hoursParsed) && hoursParsed > 0 ? hoursParsed : 24;
      const cacheKey = `${hoursParam}:${limit}`;
      const hit = historyCache.get(cacheKey);
      if (hit && Date.now() - hit.at < 60_000) {
        return reply({ success: true, history: hit.rows }, 200, req);
      }

      await ensureTable();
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

      if (historyCache.size > 20) historyCache.clear();
      historyCache.set(cacheKey, { at: Date.now(), rows });
      return reply({ success: true, history: rows }, 200, req);
    }

    return null;
  };
}
