import { rawHttpContract } from "@prisma/composer/http";
import node from "@prisma/composer/node";
import { compute, rawPostgres } from "@prisma/composer-prisma-cloud";

export default compute({
  name: "api",
  deps: { db: rawPostgres() },
  build: node({ module: import.meta.url, entry: "../dist/server.mjs" }),
  // The web (gateway) service proxies browser /api/* traffic to this
  // service over raw HTTP (see apps/web/server.ts).
  expose: { http: rawHttpContract },
});
