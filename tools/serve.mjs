// Serves the site on this computer the way a static host would.
//
//   node tools/serve.mjs [--port 8080] [--folder site]
//
// Plain files, and "Access-Control-Allow-Origin: *" as on GitHub Pages, because other
// agentic sites read this one's public files. It listens on this computer only.

import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const option = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const PORT = Number(option("port", process.env.PORT || 8080));
const ROOT = resolve(option("folder", fileURLToPath(new URL("../site", import.meta.url))));

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".hocon": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8" };

/** The file for an address, or null. Never anything outside the served folder. */
export function fileFor(pathname, root = ROOT) {
  let path;
  try { path = decodeURIComponent(pathname); } catch { return null; }
  if (path.includes("\0")) return null;
  let file = join(root, normalize(path));
  if (file !== root && !file.startsWith(root + sep)) return null;
  try {
    if (statSync(file).isDirectory()) file = join(file, "index.html");
    return statSync(file).isFile() ? file : null;
  } catch { return null; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer((request, response) => {
    const file = ["GET", "HEAD"].includes(request.method) ? fileFor(new URL(request.url, "http://local").pathname) : null;
    const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (!file) { response.writeHead(404, { ...headers, "Content-Type": "text/plain" }); response.end("Not found"); return; }
    response.writeHead(200, { ...headers, "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream" });
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
  }).listen(PORT, "127.0.0.1", () => console.log(`On Your Tab: http://localhost:${PORT}/  (Ctrl+C to stop)`));
}
