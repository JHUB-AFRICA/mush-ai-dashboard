/** Telemetry + stream-link routes that keep the database quiet:
 *  - readings are buffered in memory and written to Postgres in ONE insert per minute
 *  - "latest reading" is answered from memory (no query)
 *  - chart history and the stream link are cached */
export function makeTelemetryRoutes(sql: any, reply: (d: unknown, s?: number) => Response, ensureTable: () => Promise<void>, secret?: string) {
  const FLUSH_MS = (Number(process.env.TELEMETRY_FLUSH_SECONDS) || 60) * 1000;
  const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

  let buffer: any[] = [];
  let latest: any = null;
  let lastValid: any = null;
  let loading: Promise<void> | null = null;
  const historyCache = new Map<string, { at: number; rows: any[] }>();
  let streamCache: { at: number; row: any } | null = null;

  // One-time read after a restart, so the dashboard has something to show before the first reading arrives.
  const loadOnce = () => {
    loading ??= (async () => {
      await ensureTable();
      const a = await sql`SELECT * FROM "SensorLog" ORDER BY "timestamp" DESC LIMIT 1`;
      if (!latest) latest = a[0] ?? null;
      if (!lastValid) {
        if (latest && !(latest.temperature === 0 && latest.humidity === 0)) lastValid = latest;
        else {
          const b = await sql`SELECT * FROM "SensorLog" WHERE "temperature" > 0 AND "humidity" > 0
            ORDER BY "timestamp" DESC LIMIT 1`;
          lastValid = b[0] ?? null;
        }
      }
    })().catch((e) => { loading = null; throw e; });
    return loading;
  };

  async function flush() {
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    try {
      await ensureTable();
      const params: any[] = [];
      const tuples = batch.map((r, i) => {
        params.push(r.id, r.deviceId, r.co2, r.temperature, r.humidity, r.moisture, r.light, r.timestamp.toISOString());
        const o = i * 8;
        return "(" + Array.from({ length: 8 }, (_, k) => "$" + (o + k + 1)).join(",") + ")";
      });
      await sql.unsafe(
        `INSERT INTO "SensorLog" ("id","deviceId","co2","temperature","humidity","moisture","light","timestamp")
         VALUES ${tuples.join(",")}
         ON CONFLICT ("id") DO NOTHING`, params);
    } catch (e) {
      console.error("telemetry flush failed, keeping readings:", e);
      buffer = batch.concat(buffer).slice(-2000);
    }
  }
  setInterval(flush, FLUSH_MS);
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { flush().finally(() => process.exit(0)); });

  return async function handle(req: Request, url: URL): Promise<Response | null> {
    const p = url.pathname;

    if (req.method === "POST" && p === "/api/telemetry") {
      const b: any = await req.json();
      if (![b.co2, b.temperature, b.humidity, b.moisture, b.light].every(isNum)) {
        return reply({ success: false, error: "co2, temperature, humidity, moisture and light must be numbers" }, 400);
      }
      let moisture = Number(b.moisture);
      if (moisture > 100) moisture = Math.min(100, Math.max(0, Math.round((moisture / 1023) * 100 * 10) / 10));
      const reading = {
        id: typeof b.id === "string" && /^[\w-]{8,64}$/.test(b.id) ? b.id : crypto.randomUUID(),
        deviceId: b.deviceId ?? "pie-node-01",
        co2: b.co2, temperature: b.temperature, humidity: b.humidity, moisture, light: b.light,
        timestamp: new Date(),
      };
      buffer.push(reading);
      latest = reading;
      if (reading.temperature > 0 && reading.humidity > 0) lastValid = reading;
      if (buffer.length >= 500) void flush();
      return reply({ success: true, data: reading }, 201);
    }

    // Pi store-and-forward: readings kept on the Pi while offline, uploaded later with their ORIGINAL timestamps
    if (req.method === "POST" && p === "/api/telemetry/batch") {
      if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
        return reply({ success: false, error: "unauthorized" }, 401);
      const b: any = await req.json();
      const rows: any[] = [];
      for (const r of (Array.isArray(b.readings) ? b.readings : []).slice(0, 1000)) {
        if (![r.co2, r.temperature, r.humidity, r.moisture, r.light].every(isNum)) continue;
        const t = new Date(r.timestamp);
        if (isNaN(t.getTime()) || t.getTime() > Date.now() + 5 * 60000) continue;
        let moisture = Number(r.moisture);
        if (moisture > 100) moisture = Math.min(100, Math.max(0, Math.round((moisture / 1023) * 100 * 10) / 10));
        rows.push({
          id: typeof r.id === "string" && /^[\w-]{8,64}$/.test(r.id) ? r.id : crypto.randomUUID(),
          deviceId: r.deviceId ?? "pie-node-01", co2: r.co2, temperature: r.temperature,
          humidity: r.humidity, moisture, light: r.light, timestamp: t,
        });
      }
      if (rows.length > 0) {
        await ensureTable();
        const params: any[] = [];
        const tuples = rows.map((r, i) => {
          params.push(r.id, r.deviceId, r.co2, r.temperature, r.humidity, r.moisture, r.light, r.timestamp.toISOString());
          const o = i * 8;
          return "(" + Array.from({ length: 8 }, (_, k) => "$" + (o + k + 1)).join(",") + ")";
        });
        await sql.unsafe(
          `INSERT INTO "SensorLog" ("id","deviceId","co2","temperature","humidity","moisture","light","timestamp")
           VALUES ${tuples.join(",")} ON CONFLICT ("id") DO NOTHING`, params);
        historyCache.clear();
      }
      return reply({ success: true, received: rows.length });
    }

    if (req.method === "GET" && p === "/api/status") {
      await loadOnce();
      let shown = latest;
      if (latest && latest.temperature === 0 && latest.humidity === 0 && lastValid) {
        shown = { ...lastValid, timestamp: latest.timestamp, dropoutFiltered: true };
      }
      const ageSeconds = latest ? Math.floor((Date.now() - new Date(latest.timestamp).getTime()) / 1000) : null;
      const isLive = ageSeconds !== null && ageSeconds < 30;
      return reply({
        success: true, telemetry: shown,
        health: { isLive, ageSeconds, rpiStatus: isLive ? "connected" : "offline", arduinoStatus: isLive ? "streaming" : "offline" },
      });
    }

    if (req.method === "GET" && p === "/api/telemetry/history") {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "300", 10) || 300, 1), 1000);
      const hours = parseFloat(url.searchParams.get("hours") || "24") || 24;
      const key = `${hours}:${limit}`;
      const hit = historyCache.get(key);
      if (hit && Date.now() - hit.at < 60000) return reply({ success: true, history: hit.rows });

      await ensureTable();
      let rows = await sql`
        SELECT * FROM "SensorLog"
        WHERE "timestamp" >= now() - (${hours} || ' hours')::INTERVAL
          AND NOT ("temperature" = 0 AND "humidity" = 0)
        ORDER BY "timestamp" ASC LIMIT ${limit}`;
      if (rows.length === 0) {
        const fallback = await sql`
          SELECT * FROM "SensorLog" WHERE NOT ("temperature" = 0 AND "humidity" = 0)
          ORDER BY "timestamp" DESC LIMIT ${limit}`;
        rows = fallback.reverse();
      }
      if (historyCache.size > 20) historyCache.clear();
      historyCache.set(key, { at: Date.now(), rows });
      return reply({ success: true, history: rows });
    }

    // the external (VIGI) stream link: the dashboard may ask often, the link rarely changes
    if (req.method === "GET" && p === "/api/stream") {
      if (!streamCache || Date.now() - streamCache.at > 30000) {
        await ensureTable();
        const rows = await sql`SELECT "url","updatedAt" FROM "StreamLink" WHERE "id" = 'vigi'`;
        streamCache = { at: Date.now(), row: rows[0] ?? null };
      }
      return reply({ success: true, stream: streamCache.row });
    }

    return null;
  };
}
