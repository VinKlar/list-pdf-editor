import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const port = Number(process.env.PDF_EDITOR_PORT || 8080);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".md": "text/markdown; charset=utf-8" };
const clients = new Map();
let hadClients = false;
let emptySince = 0;

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    const clientId = url.searchParams.get("id");
    if (request.method === "POST" && url.pathname === "/__heartbeat" && clientId) {
      clients.set(clientId, Date.now()); hadClients = true; emptySince = 0;
      response.writeHead(204, { "Cache-Control": "no-store" }); response.end(); return;
    }
    if (request.method === "POST" && url.pathname === "/__disconnect" && clientId) {
      clients.delete(clientId); if (!clients.size) emptySince = Date.now();
      response.writeHead(204, { "Cache-Control": "no-store" }); response.end(); return;
    }
    const relative = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, "") || "index.html";
    const path = resolve(root, relative);
    if (path !== root && !path.startsWith(`${root}${sep}`)) throw new Error("Invalid path");
    const info = await stat(path); const file = info.isDirectory() ? join(path, "index.html") : path;
    response.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }); response.end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`PDF editor: http://127.0.0.1:${port}`));

setInterval(() => {
  const now = Date.now();
  for (const [id, seen] of clients) if (now - seen > 12000) clients.delete(id);
  if (hadClients && !clients.size) {
    emptySince ||= now;
    if (now - emptySince >= 5000) server.close(() => process.exit(0));
  }
}, 2000).unref();
