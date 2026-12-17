/**
 * Lightweight static file server for the Angular SPA bundle.
 * Bundled by Bun into dist/server.js alongside the static output
 * (root script: `bun build server.ts --target=bun --outfile dist/server.js`).
 *
 * In Docker, Nginx serves the bundle and proxies /api to the backend.
 * On Prisma there is no Nginx: the web service declares a raw-HTTP
 * dependency on the API service (see service.ts/module.ts) and this server
 * proxies /api/* and /health through that binding (service.load().api).
 * API_URL (or API_ORIGIN / BACKEND_URL) remains as a fallback for running
 * the built server directly (local/Docker-style setups).
 */
import service from "./src/service.ts";
import { statSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";

const DIST = new URL(".", import.meta.url).pathname;
interface ApiBinding {
  url: string;
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
}

let apiBinding: ApiBinding | null = null;
try {
  // Composer binding (Prisma dev/deploy): { url, fetch } for the API service.
  apiBinding = (service.load() as { api?: ApiBinding } | undefined)?.api ?? null;
} catch {
  // Running outside Composer (local `bun dist/server.js`) — env fallback below.
}

const API_ORIGIN = (apiBinding?.url ?? process.env.API_URL ?? process.env.API_ORIGIN ?? process.env.BACKEND_URL ?? "").replace(/\/+$/, "");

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
  const headers = new Headers(req.headers);
  headers.delete("host");
  // Ask upstream for identity encoding: forwarding a gzipped fetch Response
  // verbatim breaks larger bodies (its content-length no longer matches the
  // decompressed stream Bun hands back, truncating e.g. /api/captures to 0).
  headers.delete("accept-encoding");
  const init = {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    duplex: req.method === "GET" || req.method === "HEAD" ? undefined : "half",
  } as RequestInit;
  const upstream = apiBinding
    ? // Composer raw-HTTP client: resolves the path against the API origin.
      await apiBinding.fetch(`${url.pathname}${url.search}`, init)
    : await fetch(`${API_ORIGIN}${url.pathname}${url.search}`, init);
  // Materialize the body and drop stale length/encoding headers.
  const body = await upstream.text();
  const respHeaders = new Headers(upstream.headers);
  respHeaders.delete("content-length");
  respHeaders.delete("content-encoding");
  const setCookies = (upstream.headers as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  if (setCookies.length) {
    respHeaders.delete("set-cookie");
    for (const cookie of setCookies) respHeaders.append("set-cookie", cookie);
  }
  return new Response(body, { status: upstream.status, headers: respHeaders });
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
