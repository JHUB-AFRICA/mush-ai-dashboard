import { rawHttp } from "@prisma/composer/http";
import node from "@prisma/composer/node";
import { compute } from "@prisma/composer-prisma-cloud";

export default compute({
  name: "web",
  deps: { api: rawHttp() },
  build: node({ module: import.meta.url, dir: "../dist", entry: "server.js" }),
});
