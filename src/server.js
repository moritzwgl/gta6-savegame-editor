import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../docs");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
};

/**
 * Create a lightweight static preview HTTP server for the `docs/` client-side app.
 * No savegames or encryption keys are ever processed or stored on the server.
 */
export function createSaveEditorServer({ publicDir = PUBLIC_DIR } = {}) {
  const rootDir = path.resolve(publicDir);

  return http.createServer((req, res) => {
    const method = req.method || "GET";
    if (method !== "GET" && method !== "HEAD") {
      const body = "Method Not Allowed\n";
      res.writeHead(405, {
        "Content-Type": "text/plain; charset=utf-8",
        Allow: "GET, HEAD",
        "Content-Length": Buffer.byteLength(body),
      });
      return res.end(body);
    }

    let pathname = "/";
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      pathname = decodeURIComponent(url.pathname);
    } catch {
      const body = "Bad Request\n";
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(body) });
      return res.end(body);
    }

    const reqPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const safeFile = path.resolve(rootDir, reqPath);
    const insideRoot = safeFile === rootDir || safeFile.startsWith(rootDir + path.sep);

    if (insideRoot && fs.existsSync(safeFile) && fs.statSync(safeFile).isFile()) {
      const ext = path.extname(safeFile).toLowerCase();
      const stat = fs.statSync(safeFile);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Content-Length": stat.size,
        "Cache-Control": "no-cache",
      });
      if (method === "HEAD") return res.end();
      return fs.createReadStream(safeFile).pipe(res);
    }

    const notFound = "Not Found\n";
    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": Buffer.byteLength(notFound),
    });
    return method === "HEAD" ? res.end() : res.end(notFound);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT || 3846);
  const host = process.env.HOST || "127.0.0.1";
  const server = createSaveEditorServer();
  server.listen(port, host, () => {
    console.log(`GTA VI Savegame Editor static preview running at http://${host}:${port}`);
    console.log(`Serving client-side bundle from: ${PUBLIC_DIR}`);
  });
}
