/**
 * Lightweight static file server for the Angular SPA bundle.
 * Bundled by Bun into dist/server.js alongside the static output
 * (root script: `bun build server.ts --target=bun --outfile dist/server.js`).
 *
 * In Docker, Nginx serves the bundle and proxies /api to the backend.
 * On Prisma Compute there is no Nginx, so when API_URL (or API_ORIGIN /
 * BACKEND_URL) is set this server proxies /api/* and /health to the API
 * service; otherwise it only serves static files.
 */
import service from "./src/service.ts";
import { statSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";

const DIST = new URL(".", import.meta.url).pathname;
const API_ORIGIN = (process.env.API_URL ?? process.env.API_ORIGIN ?? process.env.BACKEND_URL ?? "").replace(/\/+$/, "");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function serveFile(filePath: string): Response {
  const ext = extname(filePath);
  const noCache = ext === ".html";
  return new Response(readFileSync(filePath), {
    headers: {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      ...(noCache ? { "Cache-Control": "no-cache" } : {}),
    },
  });
}

async function proxyToApi(req: Request, url: URL): Promise<Response> {
  const target = `${API_ORIGIN}${url.pathname}${url.search}`;
  const headers = new Headers(req.headers);
  headers.delete("host");
  return fetch(target, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    duplex: req.method === "GET" || req.method === "HEAD" ? undefined : "half",
  } as RequestInit);
}

Bun.serve({
  port: service.port(),
  hostname: "0.0.0.0",
  async fetch(req) {
    const url = new URL(req.url);

    if (API_ORIGIN && (url.pathname.startsWith("/api/") || url.pathname === "/health")) {
      try {
        return await proxyToApi(req, url);
      } catch {
        return Response.json({ success: false, error: "API proxy failed" }, { status: 502 });
      }
    }

    const filePath = join(DIST, url.pathname === "/" ? "index.html" : url.pathname);
    try {
      if (statSync(filePath).isFile()) return serveFile(filePath);
      throw new Error("not a file");
    } catch {
      // SPA fallback — the client router handles unknown paths
      return serveFile(join(DIST, "index.html"));
    }
  },
});

console.log(`Mush-AI web (Angular SPA) running on port ${service.port()}${API_ORIGIN ? ` (proxying /api to ${API_ORIGIN})` : ""}`);
