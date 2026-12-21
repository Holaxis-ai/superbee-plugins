import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname } from "node:path";
import assert from "node:assert/strict";
import { local, policies } from "./compile.mjs";

// Load the exact files once. No incoming URL is ever used as a filesystem path.
const headers = JSON.parse(await readFile("preview/headers.json", "utf8"));
const types = { ".js": "text/javascript", ".html": "text/html", ".md": "text/markdown", ".json": "application/json" };
const routes = new Map();
for (const item of await readdir("preview/site", { recursive: true, withFileTypes: true })) {
  if (!item.isFile()) continue;
  const file = item.parentPath + "/" + item.name;
  const path = file.replaceAll("\\", "/").slice("preview/site".length).replace(/\/index\.html$/, "/");
  routes.set(path, await readFile(file));
}
const entries = Array.from(routes.keys()).filter(path => path.startsWith("/_view/") && path.endsWith(".html"));
assert.equal(entries.length, 1);
assert.deepEqual(headers, policies(local, entries[0]), "Only serve a protected loopback preview");
createServer((req, res) => {
  const path = req.url;
  if (req.headers.host !== new URL(local).host || req.method !== "GET" || !routes.has(path)) {
    return res.writeHead(404).end();
  }
  const type = path.endsWith("/") ? "text/html" : types[extname(path)] ?? "text/plain";
  res.writeHead(200, {
    "Content-Type": type + "; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", ...headers[path],
  });
  res.end(routes.get(path));
}).listen(4173, "127.0.0.1", () => console.log(local));
