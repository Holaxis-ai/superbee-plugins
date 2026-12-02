// Run from apps/mcp after building. The client communicates with the installed binary over stdio.
import { registrationAcceptance } from "./registration.mjs";
import { appShellClient } from "./producer.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  appendFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { plugin: { type: "string" }, browser: { type: "boolean" } },
});
if (positionals.length !== 1)
  throw new Error(
    "usage: node test/acceptance.mjs <compatible-cli.tgz> [--plugin <built-plugin.tgz>] [--browser]",
  );
const cli = path.resolve(positionals[0]);
const scratch = await mkdtemp(path.join(tmpdir(), "sb-mcp-plugin-"));
const install = path.join(scratch, "install");
const bundle = path.join(scratch, "bundle");
const home = path.join(scratch, "home");
const docId = "tasks/one";
const viewId = "views-registry/editor";
const target = path.join(bundle, docId + ".md");
const client = new Client({ name: "fixture-mcp-host", version: "1" }, appShellClient);
const tool = async (name, args) => {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(!reply.isError, JSON.stringify(reply.content));
  return reply;
};
const read = () => readFile(target, "utf8");
async function document() {
  const shown = await tool("show_document", { docId });
  const claim = shown.content[0].text.match(
    /\[agentstate-claim:v1:([\w-]+)\]/,
  )[1];
  return (await tool("resolve_document", { claim })).structuredContent.document;
}
/** The app's own tools beside the document tools of a fixed-folder server. */
const OWN_TOOLS = [
  "authorize_durable_view",
  "close_durable_view",
  "durable_view_bridge",
  "finish_view_action",
  "list_views",
  "poll_durable_view",
  "prepare_view_action",
  "resolve_document",
  "resolve_launch",
  "resume_durable_view",
  "save_transient_view",
  "show_document",
  "show_view",
];

/** Every offered row is one tool with the row's name, title, description, input and derived hints. */
async function operationTools({ tools, rows }) {
  assert.ok(rows.length > 0);
  assert.deepEqual(
    tools.map((t) => t.name).sort(),
    [...OWN_TOOLS, ...rows.map((row) => row.toolName)].sort(),
  );
  for (const row of rows) {
    const t = tools.find((candidate) => candidate.name === row.toolName);
    assert.equal(t.title, row.title, row.toolName);
    assert.equal(t.description, row.description, row.toolName);
    assert.deepEqual(
      t.annotations,
      row.writes
        ? {
            readOnlyHint: false,
            destructiveHint: row.annotations.destructiveHint,
            idempotentHint: row.annotations.idempotentHint,
            openWorldHint: false,
          }
        : {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
      row.toolName,
    );
    const { bundleId, ...properties } = t.inputSchema.properties;
    assert.equal(bundleId.type, "string", row.toolName);
    assert.deepEqual(properties, row.inputJsonSchema.properties ?? {});
    assert.deepEqual(t.inputSchema.required, row.inputJsonSchema.required);
    assert.equal(t.inputSchema.additionalProperties, false, row.toolName);
  }
}

/** One read and one write through the typed tools, on the folder this server was started on. */
async function readAndWrite({ call, tool }) {
  const read = (await tool("read_document", { documentId: docId }))
    .structuredContent;
  assert.equal(read.ok, true);
  assert.equal(read.operationId, "documents.read.v1");
  assert.equal(read.data.document.frontmatter.type, "Task");
  const created = (
    await tool("create_document", {
      documentId: "tasks/two",
      expectAbsent: true,
      frontmatter: { type: "Task", title: "Two", status: "todo" },
      body: "Written through MCP.\n",
    })
  ).structuredContent;
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.match(
    await readFile(path.join(bundle, "tasks/two.md"), "utf8"),
    /^title: Two$/m,
  );
  const again = (
    await tool("read_document", { documentId: "tasks/two", bundleId: "bundle" })
  ).structuredContent;
  assert.equal(again.data.document.body, "Written through MCP.\n");
  // The operation words its own refusal; the answer is the envelope, marked as an error.
  const missing = await call("read_document", { documentId: "tasks/none" });
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.error.code, "document_not_found");
  assert.deepEqual(JSON.parse(missing.content[0].text), missing.structuredContent);
  const other = await call("read_document", {
    documentId: docId,
    bundleId: "another",
  });
  assert.equal(other.isError, true);
  assert.equal(other.structuredContent.error.code, "invalid_input");
  const invalid = await call("search_documents", { query: "task", limit: 51 });
  assert.equal(invalid.structuredContent.error.code, "invalid_input");
}

try {
  for (const dir of [
    install,
    home,
    "conventions",
    "tasks",
    "views",
    "views-registry",
  ]) {
    await mkdir(path.isAbsolute(dir) ? dir : path.join(bundle, dir), {
      recursive: true,
    });
  }
  const fixture = async (name, text) =>
    writeFile(path.join(bundle, name), text);
  await fixture("index.md", "---\nokf_version: '0.1'\n---\n# Fixture\n");
  await fixture(
    "conventions/task.md",
    "---\ntype: Convention\ntitle: Task\ngoverns: Task\npath: tasks/\nfields:\n  required: [title, status]\n  values:\n    status: [todo, done]\n---\n",
  );
  await fixture(
    "tasks/one.md",
    "---\ntype: Task\ntitle: One\nstatus: todo\n---\nA **formatted** task.\n",
  );
  await fixture(
    viewId + ".md",
    "---\ntype: View\ntitle: Editor\nentry: views/editor.html\naccess: bundle-propose\n---\n",
  );
  await fixture(
    "views/editor.html",
    "<!doctype html><title>Registered editor</title><p>Registered editor</p>",
  );
  let plugin;
  if (values.plugin) {
    plugin = path.resolve(values.plugin);
  } else {
    const [packed] = JSON.parse(
      execFileSync(
        "npm",
        ["pack", "--json", "--ignore-scripts", "--pack-destination", scratch],
        { encoding: "utf8" },
      ),
    );
    plugin = path.join(scratch, packed.filename);
  }
  await writeFile(path.join(install, "package.json"), '{"private":true}');
  execFileSync(
    "npm",
    [
      "install",
      "--offline",
      "--cache",
      path.join(scratch, "empty-cache"),
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      cli,
      plugin,
    ],
    { cwd: install },
  );
  const bin = path.join(install, "node_modules/.bin/superbee-mcp");
  await registrationAcceptance(bin, scratch, bundle);
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [bin, "--dir", bundle, "--actor", "process:plugin-test"],
      cwd: install,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        SUPERBEE_NO_AUTOPULL: "1",
        SUPERBEE_NO_UPDATE_CHECK: "1",
      },
      stderr: "inherit",
    }),
  );
  const tools = (await client.listTools()).tools;
  // The installed library's tools table is the source of every document tool's contract.
  const library = await import(
    pathToFileURL(
      createRequire(path.join(install, "package.json")).resolve(
        "@superbee/cli/view-workspace/v1",
      ),
    ).href
  );
  // Every row but documents.verify.v1: a verification is a person's act, not an agent's.
  await operationTools({
    tools,
    rows: library
      .localOperationTools()
      .filter(
        (row) =>
          ![
            "documents.verify.v1",
            // Held back until the library records the agent as a Kind draft's producer.
            "kinds.preview-draft.v1",
            "kinds.apply-draft.v1",
          ].includes(row.operationId),
      ),
  });
  const resources = new Map();
  for (const r of (await client.listResources()).resources) {
    const { text } = (await client.readResource({ uri: r.uri })).contents[0];
    assert.ok(r.uri.includes(createHash("sha256").update(text).digest("hex")));
    resources.set(r.uri, text);
  }
  assert.equal(resources.size, 2);
  for (const n of [
    "authorize_durable_view",
    "prepare_view_action",
    "finish_view_action",
    "durable_view_bridge",
  ]) {
    assert.deepEqual(tools.find((t) => t.name === n)._meta.ui.visibility, [
      "app",
    ]);
  }
  await readAndWrite({
    tool,
    call: (name, args) => client.callTool({ name, arguments: args }),
  });
  const original = await document();
  assert.match(original.html, /<strong>formatted<\/strong>/);
  assert.ok(
    (await tool("list_views", {})).structuredContent.views.some(
      (view) => view.id === viewId,
    ),
  );
  const searched = (await tool("search_documents", { query: "formatted" }))
    .structuredContent;
  assert.equal(searched.ok, true);
  assert.deepEqual(
    searched.data.hits.map((hit) => hit.id),
    [docId],
  );
  const registered = (await tool("show_view", { viewId })).structuredContent;
  const launchId = registered.launch.launchId;
  const bridge = async (id) =>
    (
      await tool("durable_view_bridge", {
        launchId: id,
        request: { bridge: "v0", type: "render-document", id: "r", docId },
      })
    ).structuredContent.outcome.reply;
  assert.equal((await bridge(launchId)).type, "error");
  await tool("authorize_durable_view", { launchId });
  assert.equal((await bridge(launchId)).result.html, original.html);
  const prepare = async (id, value) =>
    (
      await tool("prepare_view_action", {
        launchId: id,
        requestId: "field",
        action: {
          kind: "document.set-field",
          field: "status",
          docId,
          value,
          expectedVersion: (await document()).version,
        },
      })
    ).structuredContent.result;
  const finish = async (id, result, decision) =>
    (
      await tool("finish_view_action", {
        launchId: id,
        approvalToken: result.approvalToken,
        decision,
      })
    ).structuredContent.result;
  const pending = await prepare(launchId, "done");
  assert.equal(pending.confirmation.before, "todo");
  assert.match(await read(), /^status: todo$/m);
  assert.equal((await finish(launchId, pending, "commit")).status, "committed");
  assert.match(await read(), /^status: done$/m);
  const temporary = (
    await tool("show_view", {
      mode: "transient",
      title: "Temporary editor",
      html: "<!doctype html><title>Temp</title>",
      access: "bundle-propose",
    })
  ).structuredContent;
  const tempId = temporary.launch.launchId;
  await tool("authorize_durable_view", { launchId: tempId });
  assert.equal(
    (await bridge(tempId)).result.document.version,
    (await document()).version,
  );
  const stale = await prepare(tempId, "todo");
  await appendFile(target, "Concurrent edit.\n");
  const newer = await read();
  assert.equal((await finish(tempId, stale, "commit")).status, "conflict");
  assert.equal(await read(), newer);
  const confirmed = await prepare(tempId, "todo");
  assert.equal((await finish(tempId, confirmed, "commit")).status, "committed");
  for (const id of [tempId, launchId]) {
    await tool("close_durable_view", { launchId: id });
    assert.equal((await bridge(id)).type, "error");
  }
  // Add a label with the installed public CLI and open it from a second plugin process.
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "import {main} from '@superbee/cli'; await main(['catalog','add','proof','--dir',process.argv[1]]);",
      bundle,
    ],
    {
      cwd: install,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        SUPERBEE_NO_AUTOPULL: "1",
        SUPERBEE_NO_UPDATE_CHECK: "1",
      },
    },
  );
  const named = new Client({ name: "catalog-host", version: "1" }, appShellClient);
  try {
    await named.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [bin, "--workspace", "proof"],
        cwd: install,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          SUPERBEE_NO_AUTOPULL: "1",
          SUPERBEE_NO_UPDATE_CHECK: "1",
        },
      }),
    );
    const shown = await named.callTool({
      name: "show_document",
      arguments: { docId },
    });
    assert.ok(!shown.isError);
    assert.match(shown.content[0].text, /One/);
  } finally {
    await named.close();
  }
  if (values.browser) {
    const { exerciseScreens } = await import("./screens.mjs");
    await exerciseScreens({
      client,
      tool,
      tools,
      resources,
      docId,
      viewId,
      document,
      read,
    });
  }
  console.log(
    "Passed packed plugin installation, both resources, the operation tools table, a typed read and write, document, search, registered and temporary Views, confirmed edits, stale refusal and close.",
  );
} finally {
  try {
    await client.close();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
