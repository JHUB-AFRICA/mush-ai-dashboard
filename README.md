# 🍄 Mush-AI Farm Ecosystem

An end-to-end intelligent environmental monitoring and control ecosystem for indoor mushroom farming. The platform seamlessly integrates physical farm hardware (Arduino sensors & actuators, Raspberry Pi edge nodes) with a scalable cloud & container architecture powered by **Bun**, **PostgreSQL**, **Docker**, and a real-time **React web dashboard**.

---

## 🏗️ System Architecture

```
                  +--------------------------------------+
                  |         Arduino Controller           |
                  |  (Sensors: CO2, Moisture, Temp, LDR) |
                  |  (Actuators: Relays, LCD, IR remote) |
                  +-------------------+------------------+
                                      | USB Serial (115200 baud)
                                      v
                  +--------------------------------------+
                  |         PIE Edge Node (RPi)          |
                  |     (Moving Average Noise Filter)    |
                  +-------------------+------------------+
                                      | HTTP POST /api/telemetry
                                      v
      +-------------------------------------------------------------+
      |                 Mush-AI Containerized Services              |
      |                                                             |
      |  +--------------------+             +--------------------+  |
      |  |   Backend (API)    |             |  Frontend (Web UI) |  |
      |  |  Bun.serve + REST  |<---/api/----+  Nginx + React SPA |  |
      |  |     Port: 5000     |             |      Port: 80      |  |
      |  +---------+----------+             +---------+----------+  |
      |            |                                  |             |
      |            v                                  v             |
      |  +--------------------+             +--------------------+  |
      |  |     PostgreSQL     |             |  Web Clients (UI)  |  |
      |  |  (Managed via ORM) |             |  Real-time Status  |  |
      |  +--------------------+             +--------------------+  |
      +-------------------------------------------------------------+
```

---

## 🐳 Official Docker Hub Images

Production container images are hosted on Docker Hub under the `jhubafrica` organization:

| Component | Docker Hub Repository | Description |
|---|---|---|
| **Backend API** | [`jhubafrica/sm-dashboard-backend`](https://hub.docker.com/r/jhubafrica/sm-dashboard-backend) | High-performance Bun REST service (`port 5000`) |
| **Frontend UI** | [`jhubafrica/sm-dashboard-frontend`](https://hub.docker.com/r/jhubafrica/sm-dashboard-frontend) | React 18 SPA served via Nginx reverse proxy (`port 80`) |

### Run with Docker Compose

1. Configure your `.env` file with the database connection:
```bash
DATABASE_URL=postgres://user:password@host:5432/postgres?sslmode=require
```

2. Launch the backend and frontend stack:
```bash
docker compose up -d
```
The dashboard is available at **`http://localhost`** and automatically proxies `/api/` requests to the backend container.

### Build and Push Images to Docker Hub

```bash
# 1. Build images
docker compose build

# 2. Log in to Docker Hub
docker login

# 3. Push images
docker push jhubafrica/sm-dashboard-backend:latest
docker push jhubafrica/sm-dashboard-frontend:latest
```

---

## 📂 Repository Structure

| Folder | Role & Tech Stack | Documentation |
|---|---|---|
| **[`/arduino`](./arduino)** | Embedded C++ firmware on PlatformIO. Reads sensors, triggers relays, communicates over serial. | [Arduino Guide](./arduino/README.md) |
| **[`/pie`](./pie)** | Python edge daemon on Raspberry Pi. Ingests serial data, applies moving-average smoothing, syncs to cloud. Supports simulation mode. | [PIE Edge Guide](./pie/README.md) |
| **[`/backend`](./backend)** | High-throughput Bun HTTP microservice with direct SQL client and PostgreSQL storage. | [Backend Guide](./backend/README.md) |
| **[`/frontend`](./frontend)** | React 18 + Vite monitoring interface with dynamic 80/20 threshold calibration, Recharts, and CSV export. | [Frontend Guide](./frontend/README.md) |
| **Root (`/`)** | Orchestration (`docker-compose.yml`, `module.ts`, `prisma.config.ts`) and CI/CD pipelines. | See Below |

---

## 🎛️ Dynamic Calibration & Alerting Engine (80/20 Rule)

The dashboard includes a real-time threshold calibration engine:
- **Zero Database Mutations:** The PostgreSQL database retains raw, unpolluted physical telemetry in `SensorLog` for scientific and compliance integrity.
- **Dynamic Propagation:** Adjusting chamber thresholds (Temperature, Humidity, CO₂, Light, Moisture) on the **Settings** view instantly updates:
  - **Hero Banner:** Chip target labels and green/yellow warning indicator dots.
  - **Historical Trend:** Context-aware warning alerts when current climate violates target limits.
  - **Graphs & Export:** Reference threshold guide lines dynamically realign to active targets.
  - **Live Monitoring:** Active chamber badges reflect `Online · Optimal` vs `Alert · Out of Bounds`.
- **Persistent:** Calibrated threshold profiles automatically persist across sessions via browser storage.

---

## ☁️ Prisma Compute Cloud Deployment

The repository also retains compatibility with **Prisma Composer** to declare and manage cloud resources:

- **`module.ts`**: Root Composer module that provisions the PostgreSQL database (`rawPostgres()`) and connects both `api` and `web` services.
- **`prisma.config.ts`**: Prisma 8 configuration specifying target region (`eu-central-1`).
- **`.github/workflows/prisma-deploy.yml`**: GitHub Actions workflow that automatically builds and deploys branches via `prisma/cloud-deploy-action@v1`.

---

## 🌿 Git & Branching Strategy

- **`dev` (Development):** The active collaboration branch where new features, hardware configurations, and fixes are committed and pushed.
- **`prod` (Production):** The production branch reflecting the live mushroom chamber deployment. Pushes to `prod` trigger automated deployments.

---

## 🚀 Quick Start for Local Development (Without Docker)

### 1. Install Dependencies
```bash
npm install
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
cd pie && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && cd ..
```

### 2. Run Locally
- **Backend:** `cd backend && bun run src/server.ts`
- **Frontend:** `cd frontend && npm run dev` (Accessible at `http://localhost:5173`)
- **Edge Node (Simulation):** `cd pie && ALLOW_SIMULATION=true python client.py`
