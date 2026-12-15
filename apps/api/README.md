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
  -p 5000:5000 \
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
