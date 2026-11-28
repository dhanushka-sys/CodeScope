import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";

const outDir = resolve(process.cwd(), "out");
const port = Number(process.env.PLAYWRIGHT_PORT || 4173);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

async function resolveStaticFile(pathname) {
  const clean = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
  const candidates = [];
  if (!clean) {
    candidates.push(join(outDir, "index.html"));
  } else {
    candidates.push(join(outDir, clean));
    candidates.push(join(outDir, `${clean}.html`));
    candidates.push(join(outDir, clean, "index.html"));
  }

  for (const candidate of candidates) {
    const within = relative(outDir, candidate);
    if (within === ".." || within.startsWith(".." + sep) || isAbsolute(within)) continue;
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    const file = await resolveStaticFile(url.pathname);
    if (!file) {
      const notFound = join(outDir, "404.html");
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      createReadStream(notFound).on("error", () => res.end()).pipe(res);
      return;
    }
    const contentType = MIME_TYPES[extname(file).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "content-type": contentType });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  } catch (error) {
    const malformed = error instanceof URIError || error instanceof TypeError;
    res.writeHead(malformed ? 400 : 500, { "content-type": "text/plain; charset=utf-8" });
    res.end(malformed ? "Invalid request path" : "Internal static server error");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving static Next.js export on http://127.0.0.1:${port}`);
});
