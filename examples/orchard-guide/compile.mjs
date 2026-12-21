import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { build } from "esbuild";
import {
  capturePublicationSnapshot, createPublicationBridge, PUBLICATION_BRIDGE_V0, PUBLICATION_SNAPSHOT_V1,
} from "superbee/publication";
import { fingerprint, prepareSite } from "@superbee/publisher";
import { viewFrameHeaders } from "@superbee/view-host";

// Review both pins independently of the supplied bundle.
export const admission = Object.freeze({
  id: "views-registry/basket", entry: "views/basket.html", access: "bundle-read",
  entryDigest: "sha256:3501d4079325bff51da6c3e95b7cd5853659557e17fcaae84621d09b604a014f",
});
const registration = "sha256:61b4437a1c98484daab4a219c1b444ceb7a15630c829957498a8b7d416ba8b56";
export const local = "http://127.0.0.1:4173";
const hash = (data, format = "hex") => createHash("sha256").update(data).digest(format);
const integrity = data => "sha256-" + hash(data, "base64");

const style = "body{background:#faf9f4;color:#183c32;margin:3rem auto;max-width:29rem;padding:0 1rem;font:1.1rem Georgia}a{color:#135875}iframe{border:0;width:100%;height:17rem}";

export function policies(origin, entry) {
  return {
    [entry]: viewFrameHeaders(origin),
    "/basket/": { "Content-Security-Policy":
    `default-src 'none'; script-src 'self'; style-src '${integrity(style)}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; frame-src ${origin}${entry}; child-src ${origin}${entry}` },
  };
}

function layout({ contentHtml, outline, backlinks }) {
  const links = (label, rows) => rows.length ? `<p>${label} ${rows.map(row =>
    `<a href="${row.url}">${row.titleHtml}</a>`).join(" · ")}</p>` : "";
  return { mainHtml: links("Jump to", outline) + contentHtml +
    '<p><a href="/basket/">Estimate your basket total →</a></p>' + links("Linked from", backlinks) };
}

export async function compile(origin = local, root = "bundle", pin = admission) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin)) {
    throw Error("Choose an HTTPS site origin");
  }
  const snapshot = await capturePublicationSnapshot({
    schema: PUBLICATION_SNAPSHOT_V1, source: { kind: "filesystem", root: await realpath(root) },
  });
  try {
    if (pin.access !== "bundle-read") throw Error("Requires read access");
    // Use the publication owner's admission check only. Never serve this whole-bundle bridge.
    createPublicationBridge({ protocol: PUBLICATION_BRIDGE_V0, snapshot, admittedView: pin });
    const view = snapshot.manifest.views.find(v => v.id === pin.id);
    if (view.registrationVersion !== registration) throw Error("Changed registration");
    const bytes = await snapshot.readObject(view.entryObject);
    if ("sha256:" + hash(bytes) !== pin.entryDigest) throw Error("Changed entry");
    const pages = ["visit", "prices"].map(id => {
      const { frontmatter, body } = snapshot.manifest.documents.find(d => d.id === id);
      return { id, title: frontmatter.title, body };
    });
    const site = {
      title: "Hawthorn Orchard", edition: snapshot.manifest.source.okfEdition, home: "visit",
      audience: "public", pages, capabilities: ["search", "webmcp"], pageNavigation: true,
    };
    // Build a candidate in memory. The separate review digest also binds the executable and policies.
    const selected = fingerprint(site);
    const { files: publication, readPage } = prepareSite(site, selected, undefined, layout);
    const files = new Map(publication);
    const entry = "/_view/" + hash(bytes) + ".html";
    const config = { entry, integrity: integrity(bytes), row: readPage("prices") };
    const built = await build({
      entryPoints: ["host.mjs"], platform: "browser", format: "esm", bundle: true, minify: true,
      write: false, define: { CONFIG: JSON.stringify(config) },
      banner: { js: "/*! See NOTICE.txt in this directory for licenses. */" },
    });
    const js = built.outputFiles[0].contents;
    const script = "_view/" + hash(js) + ".js";
    files.set(entry.slice(1), bytes);
    files.set(script, js);
    const licenses = await Promise.all(["@superbee/core", "@superbee/view-host", "@superbee/operations", "zod"]
      .map(name => readFile("node_modules/" + name + "/LICENSE", "utf8")));
    files.set("_view/NOTICE.txt", [...new Set(licenses)].join("\n"));
    files.set("basket/index.html", `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Basket calculator · Hawthorn Orchard</title>
<style>${style}</style>
<a href="/pages/prices/">← Basket prices</a><h1>Basket calculator</h1>
<main>Opening…</main><script type="module" src="/${script}" integrity="${integrity(js)}"></script>`);
    const headers = policies(origin, entry);
    // Bind the reviewed output, including the executable, compiled grant and response policies.
    const inventory = Array.from(files, ([path, body]) => [path, hash(body)]);
    const digest = "sha256:" + hash(JSON.stringify({ selected, headers, inventory }));
    return { files, entry, headers, digest };
  } finally {
    await snapshot.close();
  }
}
