// module.ts — Prisma Composer root module (repo root)
import { module } from "@prisma/composer";
import { rawPostgres } from "@prisma/composer-prisma-cloud";
import api from "./apps/api/src/service.ts";
import web from "./apps/web/src/service.ts";

export default module("mushai-dashboard", ({ provision }) => {
  // Provision the shared Postgres database
  const db = provision(rawPostgres({ name: "database" }));

  // API backend — receives telemetry from the Raspberry Pi, serves the frontend
  provision(api, { deps: { db } });

  // Frontend — Angular + NG-ZORRO SPA, served by Bun (see apps/web/server.ts)
  provision(web);
});
