import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { verify } from "./verify.mjs";
import { admission, compile, local } from "./compile.mjs";

test("only the approved registration, entry and pages affect the reviewed output", async t => {
  const root = await mkdtemp(join(tmpdir(), "orchard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp("bundle", root, { recursive: true });
  const site = await compile();
  for (const [path, bytes] of site.files) {
    assert.doesNotMatch(path + Buffer.from(bytes).toString(), /EXCLUDED_|views-registry\/extra|views\/extra.html/);
  }
  const set = (path, value) => writeFile(join(root, path), value);
  const original = path => readFile(join("bundle", path), "utf8");
  const prices = await original("prices.md");
  await set("prices.md", prices.replace("EXCLUDED_STAFF", "other"));
  await set("private.md", (await original("private.md")) + "Private notes");
  assert.deepEqual(await compile(local, root), site);
  await set("prices.md", prices + "\nNew farm stand hours.");
  assert.notEqual((await compile(local, root)).digest, site.digest);
  assert.notEqual((await compile("https://orchard.example")).digest, site.digest);
  for (const change of [
    { id: "views-registry/unknown" }, { id: "views-registry/extra" }, { entry: "views/extra.html" },
    { access: "none" }, { entryDigest: "sha256:" + "a".repeat(64) },
  ]) {
    await assert.rejects(compile(local, root, { ...admission, ...change }), /does not exactly match|Requires read/);
  }
  const name = admission.id + ".md";
  const registration = await original(name);
  for (const access of ["none", "bundle-propose"]) {
    await set(name, registration.replace("bundle-read", access));
    await assert.rejects(compile(local, root), /cannot admit|does not exactly match/);
  }
  await set(name, registration + "changed");
  await assert.rejects(compile(local, root), /Changed registration/);
  await set(name, registration);
  await set(admission.entry, "<title>Other entry</title>");
  await assert.rejects(compile(local, root), /does not exactly match/);
});

test("reader and agent find the same page, the isolated calculator can read only that page", async t => {
  let mode = "normal";
  const requests = [];
  const server = createServer(({ url, method }, res) => {
    requests.push(method + " " + url);
    const content = files.get(url.slice(1) + (url.endsWith("/") ? "index.html" : ""));
    if (!content || method !== "GET") return res.writeHead(404).end();
    const type = url.endsWith(".js") ? "text/javascript" : url.endsWith(".json") ? "application/json" : "text/html";
    const policy = { "Content-Type": type, "Cache-Control": "no-store", ...headers[url] };
    if (url === entry && mode === "weak") delete policy["Content-Security-Policy"];
    res.writeHead(200, policy).end(url === entry && mode === "changed" ? "edited" : content);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  // Local fixture uses a random loopback port. The public build uses a fixed reviewed origin.
  const { files, entry, headers } = await compile(origin);
  await verify(origin, files, headers);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 } });
  page.setDefaultTimeout(5000);
  const foreign = [];
  await page.route("**/*", route => {
    if (route.request().url().startsWith(origin + "/")) return route.continue();
    foreign.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => {
    window.tools = {};
    window.toolManager = { registerTool(tool) { tools[tool.name] = tool; } };
  });
  await page.goto(origin);
  const search = page.getByRole("searchbox");
  await search.fill("prices");
  await search.press("Enter");
  const link = page.locator("form ol a").first();
  await link.waitFor();
  const result = await page.evaluate(() => tools.search_documents.execute({ query: "prices" }));
  assert.equal(await link.innerText(), result.data.hits[0].title);
  const published = await page.evaluate(() => tools.read_document.execute({ documentId: "prices" }));
  assert.equal(published.ok, true);
  assert.equal((await page.evaluate(() => tools.read_document.execute({ documentId: "private" }))).ok, false);
  await link.click();
  await page.getByRole("link", { name: "Paying", exact: true }).click();
  assert.equal(page.url(), origin + "/pages/prices/#paying");
  await page.locator("main a[href='/pages/visit/']").click();
  await page.getByText("basket price", { exact: true }).click();
  const response = page.waitForResponse(r => r.url() === origin + "/basket/");
  await page.getByText("Estimate your basket total").click();
  assert.equal((await response).headers()["content-security-policy"], headers["/basket/"]["Content-Security-Policy"]);

  const frame = page.frameLocator("iframe");
  const price = Number(published.data.document.body.match(/\$(\d+\.\d{2}) per basket/)[1]);
  await frame.getByText("Total $" + (2 * price).toFixed(2)).waitFor();
  await frame.getByLabel("Baskets").fill("3");
  await frame.getByText("Total $" + (3 * price).toFixed(2)).waitFor();
  await frame.getByLabel("Baskets").fill("21");
  await frame.getByText("Choose 1 to 20 baskets.").waitFor();
  const inside = page.frames()[1];
  assert.equal(await inside.evaluate(() => self.origin), "null");
  assert.equal(await page.locator("iframe").getAttribute("sandbox"), "allow-scripts");
  const request = (payload, source = inside) => source.evaluate(data => new Promise(resolve => {
    const id = "test" + Math.random();
    function receive(event) {
      if (event.data.id === id) {
        removeEventListener("message", receive);
        resolve(event.data);
      }
    }
    addEventListener("message", receive);
    parent.postMessage({ bridge: "v0", id, ...data }, "*");
    setTimeout(() => resolve(null), 1000);
  }), payload);
  const hello = (await request({ type: "hello" })).result;
  assert.equal(hello.host.kind, "oss");
  assert.equal(hello.mode, "snapshot");
  assert.equal(hello.grant, "read");
  assert.equal(hello.actionProtocol, undefined);
  assert.equal(hello.host.limits.query, 0);
  assert.equal(hello.host.limits.graphDocuments, 0);
  const { doc, version } = (await request({ bridge: "v1", type: "read-versioned", docId: "prices" })).result;
  assert.deepEqual(doc.frontmatter, { title: "Basket prices", url: "/pages/prices/" });
  assert.equal(doc.body, files.get("text/prices.md"));
  assert.match(version, /^sha256:[a-f0-9]{64}$/);
  assert.equal(version, published.data.version);
  assert.deepEqual(doc, published.data.document);
  for (const docId of ["visit", "private", admission.id, "views-registry/extra"]) {
    assert.equal((await request({ type: "read", docId })).error.code, "NOT_FOUND");
  }
  for (const payload of [
    { type: "query", params: {} }, { type: "graph", includeBodies: true },
    { type: "open-page", pageId: "views-registry/extra" }, { type: "action.propose", bridge: "v1", action: {} },
  ]) assert.equal((await request(payload)).error.code, "FORBIDDEN");
  await inside.evaluate(() => fetch("/outside").then(() => { throw Error("Frame network access"); }, () => {}));
  await page.evaluate(() => {
    const other = document.querySelector("iframe").cloneNode();
    other.name = "other";
    document.querySelector("main").appendChild(other);
  });
  await page.frameLocator('iframe[name="other"]').getByText("Loading prices").waitFor();
  assert.equal(await request({ type: "read", docId: "prices" }, page.frame({ name: "other" })), null);
  const direct = await page.goto(origin + entry);
  for (const [name, value] of Object.entries(headers[entry])) assert.equal(direct.headers()[name.toLowerCase()], value);
  assert.equal(await page.evaluate(() => self.origin), "null");
  for (mode of ["weak", "changed"]) {
    await assert.rejects(verify(origin, files, headers), mode === "weak" ? /Content-Security-Policy/ : /Unexpected deployment/);
    await page.goto(origin + "/basket/");
    await page.getByText("Unable to open this View.").waitFor();
    assert.equal(await page.locator("iframe").count(), 0);
  }
  assert.ok(requests.every(r => r.startsWith("GET ") && !r.includes("/outside") && !r.includes("?")));
  assert.deepEqual(foreign, []);
});
