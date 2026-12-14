// Local editing server for the e-portfolio.
// Serves the site and saves anything typed or uploaded in edit mode to ./content/.
// Run:  node editor-server.js   then open http://localhost:5173
// Once the content is final it gets baked into the HTML and this file is no longer needed.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const CONTENT_DIR = path.join(ROOT, "content");
const UPLOAD_DIR = path.join(CONTENT_DIR, "uploads");
const CONTENT_FILE = path.join(CONTENT_DIR, "content.json");
const PORT = Number(process.env.PORT) || 5173;
const MAX_UPLOAD = 60 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf",
  ".ico": "image/x-icon", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".mp4": "video/mp4",
};

function readContent() {
  try { return JSON.parse(fs.readFileSync(CONTENT_FILE, "utf8")); } catch { return {}; }
}
function writeContent(data) {
  const tmp = CONTENT_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, CONTENT_FILE);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new Error("too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const validId = (id) => /^[a-z0-9._-]{1,80}$/i.test(id);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/api/content" && req.method === "GET") return send(res, 200, readContent());

    if (url.pathname.startsWith("/api/slot/") && req.method === "PUT") {
      const id = decodeURIComponent(url.pathname.slice("/api/slot/".length));
      if (!validId(id)) return send(res, 400, { error: "bad id" });
      const value = JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString("utf8"));
      const data = readContent();
      data[id] = value;
      writeContent(data);
      return send(res, 200, { ok: true });
    }

    if (url.pathname === "/api/upload" && req.method === "POST") {
      const original = (url.searchParams.get("name") || "file").replace(/[^a-z0-9._-]+/gi, "-").slice(-80);
      const buf = await readBody(req, MAX_UPLOAD);
      const name = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}-${original}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
      return send(res, 200, { src: `content/uploads/${name}` });
    }

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "method" });

    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep)) return send(res, 403, "Forbidden", "text/plain");
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, "Not found", "text/plain");
      send(res, 200, buf, MIME[path.extname(file).toLowerCase()] || "application/octet-stream");
    });
  } catch (e) {
    send(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`E-portfolio editor running at http://localhost:${PORT}`);
  console.log("Edits are saved to the content/ folder. Press Ctrl+C to stop.");
});
