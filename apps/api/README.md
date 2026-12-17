# 🍄 Mush-AI Backend

The backend microservice for the Mush-AI smart mushroom cultivation system. It receives sensor telemetry from edge nodes (Raspberry Pi / PIE), persists environmental time-series data to PostgreSQL, and serves sensor status, history, cultivation batches, and harvest-yield data to the frontend dashboard.

---

## 🛠️ Tech Stack & Architecture

- **Runtime:** [Bun](https://bun.sh/) (JavaScript & TypeScript runtime)
- **Database:** PostgreSQL, provisioned through Prisma Composer
- **Database schema:** Prisma model definitions in `prisma/schema.prisma`
- **Runtime database access:** Bun's built-in PostgreSQL client (`bun` SQL); tables are initialized on first use in `src/server.ts`
- **Deployment Platform:** Docker ([`jhubafrica/sm-dashboard-backend`](https://hub.docker.com/r/jhubafrica/sm-dashboard-backend)) and [Prisma Compute](https://www.prisma.io/docs/compute)
- **Protocol:** HTTP REST with CORS enabled for cross-origin dashboard requests

---

## 🐳 Docker Deployment

The backend image is available on Docker Hub:
```bash
docker pull jhubafrica/sm-dashboard-backend:latest
```

To run standalone:
```bash
docker run -d \
  -p 5001:5000 \
  -e PORT=5000 \
  -e DATABASE_URL="postgres://user:password@host:5432/postgres?sslmode=require" \
  --name sm-backend \
  jhubafrica/sm-dashboard-backend:latest
```

> **Important:** Despite Prisma being used for schema/configuration in this project, the current server writes SQL directly with Bun's SQL client; it does not use a generated Prisma Client for these endpoints.

---

## 📂 Folder Structure

```
apps/api/
├── prisma/
│   ├── migrations/        # Prisma migration files, if present
│   └── schema.prisma      # PostgreSQL models and datasource
├── src/
│   ├── server.ts          # Bun.serve HTTP server, SQL table initialization, and API routes
│   └── service.ts         # Prisma Composer service declaration (build adapter & db dependency)
├── dist/                  # Built single-file ESM bundle (dist/server.mjs)
└── package.json           # Dependencies and build scripts
```

---

## 🔌 API Endpoints

### 1. Ingest Telemetry
- **Method:** `POST /api/telemetry`
- **Description:** Called by the Raspberry Pi (`edge/telemetry-upload/client.py`) every few seconds with smoothed sensor readings.
- **Payload:**
  ```json
  {
    "deviceId": "pie-node-01",
    "co2": 820.5,
    "temperature": 24.2,
    "humidity": 88.0,
    "moisture": 65.4,
    "light": 12.0
  }
  ```
- **Response:** `201 Created`, with the inserted reading in `data`.

### 2. Fetch Latest Status
- **Method:** `GET /api/status`
- **Description:** Returns the latest telemetry record and a heartbeat state; readings received within the previous 30 seconds are considered live.

### 3. Fetch Telemetry History
- **Method:** `GET /api/telemetry/history`
- **Description:** Returns recent readings for charts/exports. Supports `hours` and `limit` query parameters (limit is capped at 1,000).

### 4. List or Create Cultivation Batches
- **Methods:** `GET /api/batches`, `POST /api/batches`
- **Description:** Lists batches together with their yield records, or creates a batch with default cultivation details when omitted.

### 5. Record a Harvest Yield
- **Method:** `POST /api/yields`
- **Description:** Adds a flush/harvest record for a batch. The request supplies `batchId` and `freshWeightKg`; `flushNumber` defaults to 1.

---

## 🗃️ Database ERD and Schema (`prisma/schema.prisma`)

The schema has three entities. `SensorLog` captures independent sensor readings. Cultivation data is represented by `Batch` and `YieldRecord`: one batch can have zero or more yields, and each yield belongs to one batch.

```mermaid
erDiagram
    Batch ||--o{ YieldRecord : "has harvests"
    SensorLog {
        string id PK
        string deviceId
        float co2
        float temperature
        float humidity
        float moisture
        float light
        datetime timestamp
    }
    Batch {
        string id PK
        string code UK
        string strain
        string substrateComposition
        float substrateDryWeightKg
        float substrateMoisturePct
        datetime inoculationDate
        string currentStage
        string status
        datetime createdAt
    }
    YieldRecord {
        string id PK
        string batchId FK
        int flushNumber
        datetime harvestDate
        float freshWeightKg
    }
```

### Entities and relationships

| Entity | Purpose | Important fields and constraints |
|---|---|---|
| **`SensorLog`** | Append-style environmental telemetry from an edge device. | `id` is the primary key; `deviceId` defaults to `pie-node-01`; sensor values and `timestamp` are required. Indexes on `timestamp` and `(deviceId, timestamp)` support time-series and device queries. |
| **`Batch`** | A mushroom cultivation run. | `id` is the primary key; `code` is unique; strain, substrate weight/moisture, inoculation date, stage, status, and creation time describe the run. `substrateComposition` is optional. |
| **`YieldRecord`** | A single flush/harvest result for a batch. | `id` is the primary key; `batchId` references the batch's `id`; `flushNumber`, `harvestDate`, and `freshWeightKg` record the harvest. |

The Prisma model declares `Batch.yields` as a collection and `YieldRecord.batch` as the inverse relation. It configures `onDelete: Cascade`, so Prisma-managed relational schema/migrations express the behavior that removing a batch removes its yield records. `SensorLog` has no modeled relation to a batch: a reading currently identifies its source device, not which cultivation batch was in progress.

### Schema and runtime behavior

`src/server.ts` initializes these tables idempotently on first use and uses Bun SQL for API queries:

- `YieldRecord.batchId` is declared as a PostgreSQL foreign key referencing `Batch(id)` with `ON DELETE CASCADE`.
- A formal Prisma migration (`20261117100000_batch_yield_fk`) records this relational schema in version control.
- `POST /api/yields` validates that the referenced `batchId` exists before inserting harvest records.
- Ingestion (`POST /api/telemetry`) normalizes raw 10-bit ADC sensor counts (e.g. moisture > 100 scaled to percentage 0–100%) and filters dropout anomalies (0/0 temp/hum) in status and history queries.

---

## 🚀 Development & Build

### Install Dependencies
```bash
cd apps/api
npm install
```

### Build Bundle
Bun compiles and bundles dependencies into a single production ESM file:
```bash
npm run build
# Outputs to dist/server.mjs
```

### Run Locally with Bun
```bash
npm run dev:local
```

---

## 🔐 Authentication (cookie-based)

Dashboard data endpoints require a logged-in user. Accounts are stored in
the `User` table (Argon2id password hashes via `Bun.password`) and sessions
in the `Session` table (only SHA-256 token hashes are stored).

| Endpoint | Description |
|---|---|
| `POST /api/auth/register` `{name,email,password}` | Create account (password ≥ 8 chars), sets the session cookie, returns `201 {user}` |
| `POST /api/auth/login` `{email,password}` | Verify credentials, sets the session cookie |
| `POST /api/auth/logout` | Delete the session and clear the cookie |
| `GET /api/auth/me` | Current user from the cookie (`401` when logged out) |
| `GET /api/captures` | Latest ESP32-CAM photos from S3 (`esp-captures/...`), each with its camera label (`cam`) + node, presigned URLs (1h). Requires `S3_BUCKET`/`S3_ENDPOINT`/`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` env on this service. |
| `GET /api/stream` | Latest live VIGI stream URL pushed by the video tunnel (or `null`) |
| `POST /api/stream` `{streamUrl}` | Tunnel-facing (public): store the current stream URL. If `BACKEND_API_SECRET` is set here, the Bearer token must match. |

The cookie is `mush_ai_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`,
7-day expiry. It gets the `Secure` flag automatically on HTTPS (or when
`COOKIE_SECURE=true`). `POST /api/telemetry` (edge ingestion) and
`GET /api/commands/*` remain unauthenticated. CORS echoes the request
origin and allows credentials so cross-origin deployments work.

> **Temporary bypass (current):** dashboard data endpoints are open —
> protection only applies when `AUTH_REQUIRED=true` is set on the API.
> Auth endpoints remain functional, so accounts can still be created and
> used. To re-enable protection, set `AUTH_REQUIRED=true` (Docker: root
> `.env`) **and** `authEnabled: true` in the web environments, then rebuild/redeploy.

### Where users are saved (Prisma database)

Users and sessions live in the **same Postgres database Prisma provisions
for this app** (`rawPostgres` named `database` in root `module.ts` — the
database that also holds telemetry, batches and yields). The `User` /
`Session` models are declared in `prisma/schema.prisma` with migration
`20261215120000_auth`; the API also creates the tables idempotently on
first use (`ensureTable()`), so a fresh stage database works without a
manual migration step. Each Prisma stage/branch has its own database, so
accounts are per-environment.

### What enables account creation

Registration is `POST /api/auth/register` on this API, so the API process
must be running **with a reachable Postgres** and the browser must be able
to reach `/api/*` on the web origin:

| Environment | How |
|---|---|
| Prisma (recommended) | `npm run build && npx prisma dev` (local emulators, no cloud login) or `npm run deploy:prod`. The API service `expose`s a raw-HTTP port (`rawHttpContract`) and the web service consumes it via `rawHttp()` — wired in `module.ts` — so the web server proxies `/api/*` to the API with no manual URL config. |
| Docker | `docker compose up` with `DATABASE_URL` in root `.env`; Nginx proxies `/api` to `backend:5000`. |
| Manual local | `DATABASE_URL=postgres://… bun apps/api/src/server.ts` (defaults to port **5001** — macOS AirPlay squats 5000) plus the Angular dev server (its `proxy.conf.json` forwards `/api` to `:5001`). |

Then open the web app, go to **Create an account**, and submit — the first
account is created by registering (there is no seeded user).
