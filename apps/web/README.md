# 🍄 Mush-AI Frontend — Angular + NG-ZORRO

The web dashboard for the Mush-AI smart mushroom cultivation system, built with
**Angular 22** and **NG-ZORRO (Ant Design for Angular) 22**.

Design system colors are taken from the JHUB Africa logo:

| Token | Hex | Usage |
|---|---|---|
| Navy (primary) | `#262571` | Primary buttons, headings, sider, hero gradient |
| Blue | `#2A4695` | Secondary accents, humidity/info series |
| Red | `#E6292A` | Alerts / danger, CO₂ series |
| Green | `#3EA945` | Success / optimal, target bands, moisture series |

NG-ZORRO is themed via its CSS-variable build
(`ng-zorro-antd.variable.min.css`): `--ant-primary-color` and the
success/warning/error/info variables are overridden to the palette above in
`src/styles.css`.

---

## 📱 Responsive UX

One breakpoint system is used across the shell (CDK `BreakpointObserver`),
NG-ZORRO grid columns, and component CSS:

| Device | Width | Layout |
|---|---|---|
| **Mobile** | `< 768px` | No sidebar — hamburger drawer + fixed bottom tab bar (Home/Live/Cams/Batches/Graphs/Settings, safe-area aware), single-column stacking, full-width primary actions/selects, vertical grow-cycle steps, horizontally scrollable charts (readable text, no distortion), short tab labels on Batches, 40px touch targets, 16px inputs (no iOS focus zoom) |
| **Tablet** | `768–1023px` | Collapsed icon sidebar (72px, expandable via the header toggle), **no bottom bar**, 2-up metrics, stacked cards, full-width tables/descriptions scroll internally where needed |
| **Desktop** | `>= 1024px` | Expanded sidebar (232px, collapsible), 4-up hero metrics, chart + alerts side by side |

Grids use NG-ZORRO responsive columns (`nzXs`…`nzXl`); wide tables scroll
horizontally on small screens instead of overflowing the page.

---|---|
| **Desktop ≥ 1024px** | Expanded sidebar (232px, collapsible to icons), 4-up metric grid, 2-column chart/alert row |
| **Tablet 640–1023px** | Icon-only collapsed sidebar (72px) + bottom tab bar on small tablets, 2-up metrics, stacked cards |
| **Mobile < 640px** | No sidebar — hamburger drawer + fixed bottom tab bar (Home/Live/Cams/Batches/Graphs/Settings), 1–2 column grids, full-width buttons/selects, touch-friendly targets |

All grids use NG-ZORRO's responsive grid (`nzXs/nzSm/nzMd/nzLg/nzXl`), tables
scroll horizontally on small screens, and charts are fluid SVGs.

---

## 🧩 NG-ZORRO Components Used

Layout/navigation: `nz-layout`, `nz-sider`, `nz-header`, `nz-menu`, `nz-drawer`,
`nz-tabs`, `nz-radio-group`, `nz-segmented`-style controls (radio group),
`nz-icon` (registered via `provideNzIcons`).

Data display: `nz-card`, `nz-statistic`, `nz-steps` (grow cycle), `nz-table`,
`nz-descriptions`, `nz-list`, `nz-tag`, `nz-badge`, `nz-progress` (BE%),
`nz-avatar`-free custom chips, `nz-skeleton`, `nz-empty`, `nz-alert`, `nz-spin`.

Forms/controls: `nz-form`, `nz-input`, `nz-input-number`, `nz-select`,
`nz-date-picker` (available), reactive forms with validation, `NzMessageService`
toast feedback, `nz-button` (loading states).

Charts are lightweight responsive SVGs (no chart dependency): dual-axis
temperature/humidity trend on Overview, and a single-metric chart with shaded
target band + min/max reference lines on Graphs & Export.

---

## 🚀 Develop & Build

```bash
cd apps/web
npm ci
npm start          # ng serve → http://localhost:4200  (/api proxied to the local API :5001 via proxy.conf.json)
npm run build      # production build → dist/ (index.html at dist root)
```

Docker / Prisma:

- **Docker:** `apps/web/Dockerfile` builds the SPA and serves it with Nginx,
  which proxies `/api` and `/health` to the `backend` container (`nginx.conf`).
- **Prisma Compute:** root `npm run build:web` runs `ng build` and bundles
  `server.ts` (Bun) into `dist/server.js`. On Prisma the web service is
  wired to the API service over a raw-HTTP dependency (`module.ts`), so
  `/api/*` is proxied automatically; locally set `API_URL` on the web service to
  the API origin so `server.ts` proxies `/api/*`; see `.env.example`.

---

## 📂 Structure

```
apps/web/
├── angular.json            # build/serve config (outputPath dist, ZORRO variable CSS)
├── proxy.conf.json         # dev proxy: /api, /health → 127.0.0.1:5001 (local API)
├── public/assets/          # mushroom_hero.jpg, favicon.svg
├── server.ts               # Bun static server + optional /api proxy (Prisma Compute)
├── nginx.conf              # Nginx + /api reverse proxy (Docker)
└── src/
    ├── index.html          # Angular entry (DM Sans + JetBrains Mono)
    ├── styles.css          # JHUB design tokens + NG-ZORRO variable overrides
    ├── environments/       # apiBase = '' (relative; proxied in dev/Docker/Prisma)
    └── app/
        ├── app.ts          # Responsive shell: sider/drawer/bottom-nav + header
        ├── app.routes.ts   # Lazy routes: overview/monitoring/cameras/batches/graphs/settings
        ├── app.config.ts   # HttpClient, Animations, provideNzIcons
        ├── core/models/    # Telemetry/Batch/threshold types + metric metadata
        ├── core/services/  # ApiService, ThresholdsService (localStorage), TelemetryStore (5s polling)
        ├── shared/         # trend-chart, line-chart (responsive SVG)
        └── pages/          # overview, monitoring, cameras, batches, graphs, settings
```

## 🔐 Authentication

> **Temporary bypass (current):** `authEnabled: false` in
> `src/environments/environment*.ts` — the dashboard opens without login
> (guards short-circuit, no session check on startup). The login/register
> pages remain reachable and functional. To re-enable auth, set
> `authEnabled: true` in both environment files (and `AUTH_REQUIRED=true`
> on the API), then rebuild.

- **Routes:** `/login` and `/register` (guest-only) render outside the
  dashboard shell behind a centered brand card; all dashboard pages sit
  under the shell layout (`src/app/layout/`) behind `authGuard`.
- **State:** `AuthStore` (`@ngrx/signals` SignalStore in
  `src/app/core/services/auth.store.ts`) owns `user`, `status`
  (`unknown | checking | authenticated | anonymous`), `loading`, and
  `error`, with `isAuthenticated`/`userInitials` computed signals.
- **Session:** the API issues an HttpOnly `mush_ai_session` cookie on
  register/login — no token is kept in JS storage. On startup the store
  calls `GET /api/auth/me` to restore the session; guards wait for that
  check to settle, redirecting to `/login?returnUrl=…` when logged out
  and back to the dashboard when already logged in.
- **Header:** the logged-in user's avatar/name menu shows their email
  and a **Log out** action (`POST /api/auth/logout`).

## 🔌 API Contract

Relative endpoints (see `apps/api`): `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/status`,
`GET /api/telemetry/history?hours=&limit=`, `GET|POST /api/batches`,
`POST /api/yields`, `GET /api/captures`, `GET /health`.
Thresholds default to 20–24°C / 85–95% / ≤800ppm CO₂ / 200–500 lux / 55–70%
moisture and are editable in Settings (persisted in `localStorage`).
