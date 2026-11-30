// Run from the built apps/mcp directory with a packed CLI library and an executable
// containing the bundled reference MCP. Neither server loads source from a sibling checkout.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { isOperationId } from "@superbee/core/hosted-transport";
import {
  history,
  hostedWorkspace,
  startHostedFixture,
} from "./fixtures/catalog-host.mjs";

const run = promisify(execFile);
const [cliTgz, referenceBin] = process.argv.slice(2);
if (
  process.argv.length !== 4 ||
  !path.isAbsolute(cliTgz) ||
  !path.isAbsolute(referenceBin)
) {
  throw new Error(
    "usage: node test/catalog-parity.mjs /absolute/cli-library.tgz /absolute/oss-superbee-cli-executable",
  );
}

const docId = "tasks/shared";
const viewId = "views-registry/editor";
const actor = "process:catalog-test";
const scratch = await mkdtemp(path.join(tmpdir(), "sb-plugin-catalog-"));

async function fixtureBundle(folder, label) {
  const files = {
    "index.md": "---\nokf_version: '0.1'\n---\n# Catalog fixture\n",
    "conventions/task.md":
      "---\ntype: Convention\ntitle: Task\ngoverns: Task\npath: tasks/\nfields:\n  required: [title, status]\n  values:\n    status: [todo, done]\n---\n",
    [docId + ".md"]:
      `---\ntype: Task\ntitle: ${label}\nstatus: todo\n---\nUnique ${label} text.\n`,
    [viewId + ".md"]:
      "---\ntype: View\ntitle: Editor\nentry: views/editor.html\naccess: bundle-propose\n---\n",
    "views/editor.html": "<!doctype html><title>Fixture editor</title>",
  };
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(folder, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

/** The refusal every tool's advertised answer admits beside its ok shape. */
const REFUSAL_JSON_SCHEMA = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        retryable: { type: "boolean" },
      },
      required: ["code", "message", "retryable"],
      additionalProperties: false,
    },
  },
  required: ["error"],
  additionalProperties: false,
};
const WORKSPACE_PATTERN =
  "^\\s*(?:bnd_[0-9a-f]{32}|[ac-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?|b(?:[a-mo-z0-9]|[a-mo-z0-9._-][a-z0-9._-]{0,61}[a-z0-9])?|bn(?:[a-ce-z0-9]|[a-ce-z0-9._-][a-z0-9._-]{0,60}[a-z0-9])?|bnd(?:[a-z0-9]|[a-z0-9.-][a-z0-9._-]{0,59}[a-z0-9])?)\\s*$";
/** The selector rule as 0.1.0-experimental.5 first advertised it, with a lookahead. */
const LOOKAHEAD_WORKSPACE_PATTERN =
  /^\s*(?:bnd_[0-9a-f]{32}|(?!bnd_)[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?)\s*$/u;
const OPERATION_ID_PATTERN =
  "^[a-z][a-z0-9_-]*(\\.[a-z][a-z0-9_-]*)*\\.v[1-9][0-9]*$";

/**
 * The packed plugin's tool contract is the bundled reference's plus what this plugin adds on
 * purpose: a refusal shape beside each ok answer, and input rules the tools already enforced.
 */
function withPluginAdditions(name, reference) {
  const expected = structuredClone(reference);
  if (expected.output) {
    const { $schema, ...ok } = expected.output;
    expected.output = {
      type: "object",
      $schema,
      anyOf: [ok, REFUSAL_JSON_SCHEMA],
    };
  }
  const properties = expected.input.properties ?? {};
  if (properties.workspace) properties.workspace.pattern = WORKSPACE_PATTERN;
  if (name === "run_operation")
    Object.assign(properties.operationId, {
      maxLength: 128,
      pattern: OPERATION_ID_PATTERN,
    });
  if (name === "search_documents") {
    for (const field of ["query", "type", "tag", "prefix", "cursor"])
      properties[field].minLength = 1;
    Object.assign(properties.limit, { minimum: 1, maximum: 50 });
    Object.assign(properties.facets, { maxItems: 2, uniqueItems: true });
  }
  return expected;
}

async function withClient(command, args, env, exercise, plugin = false) {
  const client = new Client({ name: "parity-fixture", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command,
        args,
        cwd: scratch,
        env,
        stderr: "inherit",
      }),
    );
    const call = (name, args = {}) =>
      client.callTool({ name, arguments: args });
    const tool = async (name, args) => {
      const reply = await call(name, args);
      assert.ok(!reply.isError, name + ": " + JSON.stringify(reply.content));
      return reply;
    };
    // `code` is the refusal's structured code, which only the packed plugin answers; null marks a
    // refusal the SDK words from the advertised input schema, which carries none.
    const refused = async (name, args, message, code, retryable = false) => {
      const reply = await call(name, args);
      assert.equal(reply.isError, true, name + " must refuse");
      const [{ text }] = reply.content;
      assert.match(text, message);
      if (plugin && code !== null)
        assert.deepEqual(
          reply.structuredContent,
          { error: { code, message: text, retryable } },
          name + " refusal as data: " + text,
        );
      return text;
    };
    return await exercise({ client, tool, refused, call, plugin });
  } finally {
    await client.close();
  }
}

async function surface(client, count) {
  const { tools } = await client.listTools();
  assert.equal(tools.length, count);
  const { resources } = await client.listResources();
  assert.equal(resources.length, 2);
  const resourceIds = new Map();
  for (const { uri, mimeType } of resources) {
    const [{ text }] = (await client.readResource({ uri })).contents;
    const digest = createHash("sha256").update(text).digest("hex");
    assert.ok(uri.endsWith(`/${digest}.html`), uri);
    resourceIds.set(uri, {
      base: uri.slice(0, -(digest.length + 5)),
      mimeType,
    });
  }
  return Object.fromEntries(
    tools.map((t) => {
      const resource = t._meta?.ui?.resourceUri;
      if (resource) assert.ok(resourceIds.has(resource), t.name);
      return [
        t.name,
        {
          input: t.inputSchema,
          output: t.outputSchema,
          annotations: t.annotations,
          visibility: t._meta?.ui?.visibility,
          resource: resourceIds.get(resource),
        },
      ];
    }),
  );
}

async function showDocument(tool, workspace) {
  const reply = await tool("show_document", {
    ...(workspace && { workspace }),
    docId,
  });
  const claim = reply.content[0].text.match(
    /\[agentstate-claim:v1:([\w-]+)\]/,
  )?.[1];
  assert.ok(claim, "document claim");
  return (await tool("resolve_document", { claim })).structuredContent.document;
}

async function catalogJourney({ tool, refused }, folders) {
  const page = (await tool("list_workspaces")).structuredContent;
  assert.deepEqual(
    page.workspaces.map((w) => [w.label, w.available, w.home]).sort(),
    [
      ["alpha", true, "local"],
      ["beta", true, "local"],
      [hostedWorkspace, true, "hosted"],
    ],
  );
  assert.equal(page.truncated, false);
  assert.deepEqual(
    page.reachable.map((entry) => [entry.id, entry.home]),
    [["ro.a", "hosted"]],
  );
  assert.match(page.reachable[0].command, /checkout ro\.a --host /);
  await refused(
    "show_document",
    { workspace: "ro.a", docId },
    /Could not open.*workspace/,
    "NOT_FOUND",
  );
  const [alpha, beta] = page.workspaces.filter((w) => w.home === "local");
  assert.notEqual(alpha.id, beta.id);
  for (const entry of [alpha, beta]) {
    const own = await showDocument(tool, entry.id);
    assert.ok(own.html.includes("Unique " + entry.label + " text"));
    const found = (
      await tool("search_documents", {
        workspace: entry.label,
        query: entry.label,
      })
    ).structuredContent;
    assert.deepEqual(
      found.hits.map((h) => h.id),
      [docId],
    );
    const other = entry.label === "alpha" ? "beta" : "alpha";
    assert.equal(
      (await tool("search_documents", { workspace: entry.id, query: other }))
        .structuredContent.total,
      0,
    );
  }
  await refused("show_document", { docId }, /workspace|required/i, null);
  await refused(
    "search_documents",
    { workspace: "missing", query: "alpha" },
    /workspace/i,
    "NOT_FOUND",
  );

  const shown = await tool("show_view", { workspace: "alpha", viewId });
  const { launchId } = shown.structuredContent.launch;
  await tool("authorize_durable_view", { launchId });
  const original = await showDocument(tool, "alpha");
  const prepared = (
    await tool("prepare_view_action", {
      launchId,
      requestId: "pinned",
      action: {
        kind: "document.set-field",
        docId,
        field: "status",
        value: "done",
        expectedVersion: original.version,
      },
    })
  ).structuredContent.result;
  assert.equal(prepared.confirmation.before, "todo");
  const other = await showDocument(tool, "beta");
  assert.match(other.html, /Unique beta text/);
  const beforeBeta = await readFile(
    path.join(folders.beta, docId + ".md"),
    "utf8",
  );
  const pinned = (
    await tool("durable_view_bridge", {
      launchId,
      request: { bridge: "v0", type: "render-document", id: "pinned", docId },
    })
  ).structuredContent.outcome.reply;
  assert.equal(pinned.result.html, original.html);
  assert.equal(
    (
      await tool("finish_view_action", {
        launchId,
        approvalToken: prepared.approvalToken,
        decision: "commit",
      })
    ).structuredContent.result.status,
    "committed",
  );
  assert.match(
    await readFile(path.join(folders.alpha, docId + ".md"), "utf8"),
    /^status: done$/m,
  );
  assert.equal(
    await readFile(path.join(folders.beta, docId + ".md"), "utf8"),
    beforeBeta,
  );
  await tool("close_durable_view", { launchId });
}

async function bundleless({ tool, refused }) {
  const input = {
    mode: "transient",
    title: "No workspace",
    html: "<!doctype html><title>No workspace</title>",
  };
  await refused("show_view", input, /workspace/i, null);
  const { launch } = (await tool("show_view", { ...input, access: "none" }))
    .structuredContent;
  assert.equal(launch.access, "none");
  assert.deepEqual(launch.authorization, { authorized: true, required: false });
  const hello = async (launchId) =>
    (
      await tool("durable_view_bridge", {
        launchId,
        request: { bridge: "v0", type: "hello", id: "none" },
      })
    ).structuredContent.outcome.reply;
  assert.equal((await hello(launch.launchId)).error.code, "FORBIDDEN");
  await refused(
    "save_transient_view",
    { launchId: launch.launchId, viewId },
    /bundleless transient View cannot be saved/i,
    "USAGE",
  );
  const resumed = (
    await tool("resume_durable_view", { launchId: launch.launchId })
  ).structuredContent.view.launch;
  assert.notEqual(resumed.launchId, launch.launchId);
  assert.equal(resumed.access, "none");
  assert.equal((await hello(resumed.launchId)).error.code, "FORBIDDEN");
  await tool("close_durable_view", { launchId: resumed.launchId });
  await refused(
    "durable_view_bridge",
    {
      launchId: resumed.launchId,
      request: { bridge: "v0", type: "hello", id: "closed" },
    },
    /unknown or expired/,
    "NOT_FOUND",
  );
}

async function operations({ tool, refused }, host) {
  const list = async (workspace) =>
    (await tool("list_operations", { workspace })).structuredContent;
  assert.deepEqual((await list("alpha")).operations, []);
  await refused(
    "list_operations",
    { workspace: "missing" },
    /NOT_FOUND/,
    "NOT_FOUND",
  );
  await refused(
    "run_operation",
    { workspace: "alpha", operationId: history },
    /has no host operations/,
    "no_host_operations",
  );
  const listed = await list(hostedWorkspace);
  assert.deepEqual(
    listed.operations.map((op) => op.operationId),
    [history],
  );
  assert.equal(
    Object.hasOwn(listed.operations[0].inputJsonSchema.properties, "bundleId"),
    false,
  );
  assert.match(listed.notes.join("\n"), /folder answers it/);
  host.requests.length = 0;
  const runHistory = {
    workspace: hostedWorkspace,
    operationId: history,
    input: { documentId: "notes/via" },
  };
  const value = (await tool("run_operation", runHistory)).structuredContent;
  assert.equal(value.result.documentId, "notes/via");
  assert.equal(value.result.total, 2);
  assert.deepEqual(
    host.requests.map((r) => r.route),
    ["/sync/v1/whoami", "/sync/v1/run"],
  );
  assert.deepEqual(host.requests[1].body, {
    bundleId: hostedWorkspace,
    operationId: history,
    input: { documentId: "notes/via", bundleId: hostedWorkspace },
  });
  host.requests.length = 0;
  await refused(
    "run_operation",
    { ...runHistory, operationId: "documents.read.v1" },
    /answers documents.read.v1 from its folder/,
    "folder_answers",
  );
  await refused(
    "run_operation",
    { ...runHistory, input: { bundleId: "other" } },
    /invalid_input.*another bundle/,
    "invalid_input",
  );
  assert.deepEqual(host.requests, []);
  await refused(
    "run_operation",
    { ...runHistory, operationId: "documents.missing.v1" },
    /unknown_operation/,
    "unknown_operation",
  );
  host.setOperationsAvailable(false);
  try {
    await refused(
      "list_operations",
      { workspace: hostedWorkspace },
      /NOT_IMPLEMENTED.*does not offer operations/,
      "NOT_IMPLEMENTED",
    );
    await refused(
      "run_operation",
      runHistory,
      /NOT_IMPLEMENTED.*does not offer operations/,
      "NOT_IMPLEMENTED",
    );
  } finally {
    host.setOperationsAvailable(true);
  }
  return { listed, value };
}

/** Refusals the plugin answers as data, beyond the shared journeys. */
async function pluginRefusals({ refused }, mode) {
  const workspace = mode === "catalog" ? { workspace: "alpha" } : {};
  if (mode === "catalog") {
    // A catalog server routes launches it minted; any other launch id is unknown here.
    for (const [name, args] of [
      ["authorize_durable_view", {}],
      ["poll_durable_view", {}],
      ["prepare_view_action", { requestId: "r", action: {} }],
      ["durable_view_bridge", { request: {} }],
    ])
      await refused(
        name,
        { launchId: "missing", ...args },
        /^The active View is unknown or expired\.$/,
        "NOT_FOUND",
      );
    await refused(
      "resume_durable_view",
      { launchId: "missing" },
      /^Could not resume the registered View: The active View is unknown or expired\.$/,
      "NOT_FOUND",
    );
  } else {
    // The fixed workspace answers for every launch id; its own refusal carries no code.
    await refused(
      "authorize_durable_view",
      { launchId: "missing" },
      /^The active View changed or expired before approval\.$/,
      "RUNTIME",
    );
    await refused(
      "resume_durable_view",
      { launchId: "missing" },
      /^Could not resume the registered View: /,
      "RUNTIME",
    );
  }
  await refused(
    "resolve_document",
    { claim: "unknown-claim" },
    /Unknown, expired, or already-redeemed Superbee document claim/,
    "NOT_FOUND",
  );
  await refused(
    "resolve_launch",
    { claim: "unknown-claim" },
    /Unknown, expired, or already-redeemed Superbee View claim/,
    "NOT_FOUND",
  );
  await refused(
    "show_view",
    workspace,
    /^Could not render the Superbee View: pass exactly viewId/,
    "USAGE",
  );
  await refused(
    "show_view",
    { ...workspace, viewId: "views-registry/missing" },
    /^Could not render the Superbee View: No registered View with ID/,
    "VIEW_NOT_FOUND",
  );
  await refused(
    "show_document",
    { ...workspace, docId: "tasks/missing" },
    /^Could not display Superbee document 'tasks\/missing': ENOENT/,
    "NOT_FOUND",
  );
  await refused(
    "list_views",
    { ...workspace, cursor: "not-a-cursor" },
    /^Could not list Superbee Views: cursor is not a valid/,
    "USAGE",
  );
  await refused(
    "search_documents",
    { ...workspace, query: "alpha", limit: 51 },
    /^The search request is invalid \(limit\)\.$/,
    "USAGE",
  );
}

/**
 * Each input rule the plugin advertises is one its tool enforces: the tool refuses what the
 * advertised schema rejects (in the same words as before), and both admit the rest.
 */
/**
 * The advertised selector pattern has no lookaround (RE2-based validators cannot compile one) and
 * accepts exactly what the lookahead pattern and the selector rule accepted.
 */
function selectorPatternMatchesTheRule(pattern) {
  assert.doesNotMatch(pattern, /\(\?[=!<]/, "no lookaround in " + pattern);
  const advertised = new RegExp(pattern, "u");
  const rule = (value) => {
    const trimmed = value.trim();
    return (
      /^bnd_[0-9a-f]{32}$/.test(trimmed) ||
      (/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(trimmed) &&
        !trimmed.startsWith("bnd_"))
    );
  };
  const cases = [
    "",
    " ",
    "a",
    " alpha ",
    "\talpha\n",
    "Alpha",
    "ro.a",
    "notes.a",
    "a-",
    "-a",
    "a b",
    "a.b_c-d",
    "bnd_",
    "bnd_x",
    "bnd_abc",
    "bnd_" + "a".repeat(32),
    "bnd_" + "A".repeat(32),
    "bnd_" + "a".repeat(31),
    "bnd_" + "a".repeat(33),
    "a".repeat(64),
    "a".repeat(65),
    " " + "a".repeat(64) + " ",
  ];
  // Every string up to five characters over the letters that matter to the rule.
  const letters = ["b", "n", "d", "_", "a", ".", "-", "0", "Z", " "];
  let layer = [""];
  for (let length = 1; length <= 5; length++) {
    layer = layer.flatMap((prefix) => letters.map((c) => prefix + c));
    cases.push(...layer);
  }
  // Labels at and around the 64-character bound, after each prefix of `bnd_`.
  for (const prefix of ["", "a", "b", "bn", "bnd", "bnd_", "bnd.", "bnx", "bx"])
    for (let length = 60; length <= 66; length++)
      for (const [fill, last] of [
        ["a", "a"],
        ["-", "a"],
        ["a", "-"],
        ["_", "0"],
      ])
        if (length > prefix.length)
          cases.push(
            prefix +
              fill.repeat(Math.max(0, length - prefix.length - 1)) +
              last,
          );
  for (const value of cases) {
    const accepted = advertised.test(value);
    assert.equal(
      accepted,
      LOOKAHEAD_WORKSPACE_PATTERN.test(value),
      `lookahead pattern differs on ${JSON.stringify(value)}`,
    );
    if (value.trim().length <= 64)
      assert.equal(
        accepted,
        rule(value),
        `selector rule differs on ${JSON.stringify(value)}`,
      );
  }
  return cases.length;
}

async function advertisedInputRules({ client, call, refused }, folders) {
  const { tools } = await client.listTools();
  const selectorCases = selectorPatternMatchesTheRule(
    tools.find((t) => t.name === "list_operations").inputSchema.properties
      .workspace.pattern,
  );
  console.log(
    `The advertised workspace pattern matched the selector rule on ${selectorCases} inputs.`,
  );
  const validator = new AjvJsonSchemaValidator();
  const advertised = Object.fromEntries(
    tools.map((t) => [t.name, validator.getValidator(t.inputSchema)]),
  );
  const rejects = async (name, args, message) => {
    assert.equal(
      advertised[name](args).valid,
      false,
      `${name} advertises ${JSON.stringify(args)}`,
    );
    await refused(name, args, message, null);
  };
  const admits = async (name, args) => {
    assert.ok(
      advertised[name](args).valid,
      `${name} rejects ${JSON.stringify(args)}`,
    );
    const reply = await call(name, args);
    assert.ok(!reply.isError, name + ": " + JSON.stringify(reply.content));
  };

  const others = {
    list_operations: {},
    run_operation: { operationId: history },
    search_documents: { query: "alpha" },
    show_document: { docId },
    list_views: {},
    show_view: { viewId },
  };
  for (const workspace of [
    "Alpha",
    "bnd_abc",
    "bnd_" + "A".repeat(32),
    "-alpha",
    "alpha beta",
    "a".repeat(65),
  ])
    for (const [name, args] of Object.entries(others))
      await rejects(
        name,
        { workspace, ...args },
        /workspace must be an exact catalog ID|Too big|too_big/,
      );
  await admits("list_operations", { workspace: " alpha " });
  await admits("search_documents", { workspace: "alpha\t", query: "alpha" });

  const operationIds = [
    "Documents.history.v1",
    "documents.history",
    "documents..history.v1",
    "documents.history.v0",
    "documents." + "a".repeat(120) + ".v1",
  ];
  for (const operationId of operationIds) {
    assert.equal(isOperationId(operationId), false, operationId);
    await rejects(
      "run_operation",
      { workspace: hostedWorkspace, operationId },
      /operationId must be an operation id/,
    );
  }
  for (const operationId of [history, "a.v1", "x-y_z.q.v12"]) {
    assert.ok(isOperationId(operationId), operationId);
    assert.ok(
      advertised.run_operation({ workspace: "alpha", operationId }).valid,
      operationId,
    );
  }

  const search = { workspace: "alpha", query: "alpha" };
  for (const [field, value, reason] of [
    ["limit", 0, "limit"],
    ["limit", 51, "limit"],
    ["facets", ["type", "type"], "facets"],
    ["facets", ["type", "tags", "type"], "facets"],
    ["type", "", "filter"],
    ["tag", "", "filter"],
    ["prefix", "", "filter"],
    ["cursor", "", "cursor"],
    ["query", "", "empty-query"],
  ])
    await rejects(
      "search_documents",
      { ...search, [field]: value },
      new RegExp(`^The search request is invalid \\(${reason}\\)\\.$`),
    );
  for (const extra of [
    { limit: 1 },
    { limit: 50 },
    { facets: ["type", "tags"] },
  ])
    await admits("search_documents", { ...search, ...extra });
  assert.ok(folders.alpha);
}

/** A catalog that cannot be read is refused as data too. */
async function unreadableCatalog(command, prefix, env) {
  const files = await readdir(env.HOME, { recursive: true });
  const catalogFile = files.find(
    (file) => path.basename(file) === "catalog.json",
  );
  assert.ok(catalogFile, "the CLI keeps a catalog.json under HOME");
  const file = path.join(env.HOME, catalogFile);
  const saved = await readFile(file);
  await writeFile(file, "{not json");
  try {
    await withClient(
      command,
      prefix,
      env,
      ({ refused }) =>
        refused(
          "list_workspaces",
          {},
          /^Could not list Superbee workspaces because the private workspace catalog is unavailable or invalid\.$/,
          "USAGE",
        ),
      true,
    );
  } finally {
    await writeFile(file, saved);
  }
}

async function exercise(command, prefix, dir, host, plugin = false) {
  const home = path.join(dir, "home");
  await mkdir(home, { recursive: true });
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    SUPERBEE_NO_AUTOPULL: "1",
    SUPERBEE_NO_UPDATE_CHECK: "1",
    ...host.env,
  };
  const folders = {
    alpha: path.join(dir, "alpha"),
    beta: path.join(dir, "beta"),
  };
  for (const [label, folder] of Object.entries(folders)) {
    await fixtureBundle(folder, label);
    await run(referenceBin, ["catalog", "add", label, "--dir", folder], {
      env,
      cwd: dir,
    });
  }
  await run(
    referenceBin,
    [
      "checkout",
      hostedWorkspace,
      "--host",
      host.origin,
      "--dir",
      path.join(dir, "checkout"),
      "--json",
    ],
    { env, cwd: dir },
  );
  const fixed = await withClient(
    command,
    [...prefix, "--dir", folders.alpha, "--actor", actor],
    env,
    async (session) => {
      assert.match(
        (await showDocument(session.tool)).html,
        /Unique alpha text/,
      );
      if (plugin) await pluginRefusals(session, "fixed");
      return surface(session.client, 14);
    },
    plugin,
  );
  const catalog = await withClient(
    command,
    [...prefix, "--actor", actor],
    env,
    async (session) => {
      const tools = await surface(session.client, 17);
      await catalogJourney(session, folders);
      await bundleless(session);
      const answers = await operations(session, host);
      if (plugin) {
        await pluginRefusals(session, "catalog");
        await advertisedInputRules(session, folders);
      }
      return { tools, operations: answers };
    },
    plugin,
  );
  if (plugin) await unreadableCatalog(command, prefix, env);
  const signedOut = { ...env, SUPERBEE_CREDENTIAL_STORE: "file" };
  delete signedOut.SUPERBEE_ACCESS_TOKEN;
  host.requests.length = 0;
  await withClient(
    command,
    prefix,
    signedOut,
    async ({ tool, refused }) => {
      const listing = (await tool("list_workspaces")).structuredContent;
      assert.equal(listing.reachable, undefined);
      for (const [name, args] of [
        ["list_operations", { workspace: hostedWorkspace }],
        ["run_operation", { workspace: hostedWorkspace, operationId: history }],
      ]) {
        const message = await refused(
          name,
          args,
          /confirm the code ABCD-EFGH/,
          "sign_in_required",
        );
        assert.ok(
          message.includes(host.origin + "/activate?user_code=ABCD-EFGH"),
        );
        assert.ok(message.includes(`call ${name} again`));
      }
    },
    plugin,
  );
  assert.deepEqual(
    host.requests,
    [],
    "a signed-out caller must not run hosted operations",
  );
  return { fixed, catalog };
}

try {
  const host = await startHostedFixture();
  try {
    const expected = await exercise(
      referenceBin,
      ["mcp"],
      path.join(scratch, "reference"),
      host,
    );
    console.log(
      "Bundled reference passed the fixed-directory and catalog journeys.",
    );
    const { stdout } = await run("npm", [
      "pack",
      "--json",
      "--ignore-scripts",
      "--pack-destination",
      scratch,
    ]);
    const install = path.join(scratch, "install");
    await mkdir(install);
    await writeFile(path.join(install, "package.json"), '{"private":true}');
    await run(
      "npm",
      [
        "install",
        "--offline",
        "--cache",
        path.join(scratch, "empty-cache"),
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        cliTgz,
        path.join(scratch, JSON.parse(stdout)[0].filename),
      ],
      { cwd: install },
    );
    const plugin = path.join(install, "node_modules", ".bin", "superbee-mcp");
    const actual = await exercise(
      plugin,
      [],
      path.join(scratch, "plugin"),
      host,
      true,
    );
    for (const [mode, pluginTools, bundledTools] of [
      ["fixed", actual.fixed, expected.fixed],
      ["catalog", actual.catalog.tools, expected.catalog.tools],
    ]) {
      assert.deepEqual(
        Object.keys(pluginTools).sort(),
        Object.keys(bundledTools).sort(),
        mode + " tools",
      );
      for (const [name, contract] of Object.entries(bundledTools)) {
        assert.deepEqual(
          pluginTools[name],
          withPluginAdditions(name, contract),
          `${mode} ${name} tool contract`,
        );
      }
    }
    assert.deepEqual(
      actual.catalog.operations,
      expected.catalog.operations,
      "hosted operation responses",
    );
    console.log(
      "Packed plugin matched the bundled 14 fixed and 17 catalog tool interfaces plus its refusal shapes and input rules, and passed workspace routing, pinned edits, bundleless launches, hosted operations and refusals as data.",
    );
  } finally {
    await host.close();
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
