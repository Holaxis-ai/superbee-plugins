// Run from the built apps/mcp directory with a packed CLI library and the Superbee CLI
// executable, which sets up the catalog and hosted checkout. Nothing loads source from a
// sibling checkout.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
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
import { appShellClient, producerJourney } from "./producer.mjs";

const run = promisify(execFile);
const [cliTgz, superbeeBin] = process.argv.slice(2);
if (
  process.argv.length !== 4 ||
  !path.isAbsolute(cliTgz) ||
  !path.isAbsolute(superbeeBin)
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

/** The app's own tools, besides one per operation row: with a fixed folder, and with the catalog. */
const APP_TOOLS = [
  "authorize_durable_view",
  "close_durable_view",
  "durable_view_bridge",
  "finish_view_action",
  "poll_durable_view",
  "prepare_view_action",
  "resolve_document",
  "resolve_launch",
  "resume_durable_view",
  "save_transient_view",
  "show_document",
  "show_view",
];
const CATALOG_TOOLS = [...APP_TOOLS, "list_operations", "list_workspaces", "run_operation"];

/**
 * A document tool as the plugin advertises it: the row's contract input plus `bundleId` (a
 * catalog selector, required, in catalog mode; optional with a fixed folder), and hints derived
 * from whether the operation writes.
 */
function operationToolContract(row, mode) {
  const properties = {
    bundleId:
      mode === "catalog"
        ? {
            type: "string",
            minLength: 1,
            maxLength: 64,
            pattern: WORKSPACE_PATTERN,
            description:
              "The bundle: an exact catalog ID or label from list_workspaces.",
          }
        : {
            type: "string",
            description:
              "Optional: this server serves one bundle. Leave it out, or pass that bundle's name.",
          },
    ...(row.inputJsonSchema.properties ?? {}),
  };
  const required =
    mode === "catalog"
      ? ["bundleId", ...(row.inputJsonSchema.required ?? [])]
      : row.inputJsonSchema.required;
  return {
    input: {
      ...row.inputJsonSchema,
      type: "object",
      properties,
      ...(required ? { required } : {}),
    },
    annotations: row.writes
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
    visibility: undefined,
    resource: undefined,
  };
}

async function withClient(command, args, env, exercise) {
  const client = new Client({ name: "parity-fixture", version: "1" }, appShellClient);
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
    // `code` is the refusal's structured code; null marks a refusal the SDK words from the
    // advertised input schema, which carries none.
    const refused = async (name, args, message, code, retryable = false) => {
      const reply = await call(name, args);
      assert.equal(reply.isError, true, name + " must refuse");
      const [{ text }] = reply.content;
      assert.match(text, message);
      if (code !== null)
        assert.deepEqual(
          reply.structuredContent,
          { error: { code, message: text, retryable } },
          name + " refusal as data: " + text,
        );
      return text;
    };
    return await exercise({ client, tool, refused, call });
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

async function catalogJourney({ tool, refused, call }, folders, host) {
  const before = host.requests.length;
  const quick = (await tool("list_workspaces")).structuredContent;
  assert.equal(host.requests.length, before, "registration lookup stays offline");
  assert.equal(quick.reachable, undefined);
  const page = (await tool("list_workspaces", { details: true })).structuredContent;
  assert.deepEqual(quick.workspaces, page.workspaces.map(({ id, label }) => ({ id, label })));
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
  // The plugin's search is the shared operation: `bundleId` and the operation's envelope.
  const search = async (selector, query) => {
    const { structuredContent } = await tool(
      "search_documents",
      { bundleId: selector, query },
    );
    return structuredContent.data;
  };
  for (const entry of [alpha, beta]) {
    const own = await showDocument(tool, entry.id);
    assert.ok(own.html.includes("Unique " + entry.label + " text"));
    const found = await search(entry.label, entry.label);
    assert.deepEqual(
      found.hits.map((h) => h.id),
      [docId],
    );
    const other = entry.label === "alpha" ? "beta" : "alpha";
    assert.equal((await search(entry.id, other)).total, 0);
  }
  await refused("show_document", { docId }, /workspace|required/i, null);
  const missing = await call("search_documents", {
    bundleId: "missing",
    query: "alpha",
  });
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.error.code, "bundle_not_found");
  assert.match(missing.structuredContent.error.message, /list_workspaces/);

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

async function operations({ tool, refused }, host, folders, rows) {
  const list = async (workspace) =>
    (await tool("list_operations", { workspace })).structuredContent;
  await localOperations({ tool, refused }, list, folders, rows);
  await refused(
    "list_operations",
    { workspace: "missing" },
    /NOT_FOUND/,
    "NOT_FOUND",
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
  // Older hosts omit this field. A newer host's schema is display data only.
  assert.equal(Object.hasOwn(listed.operations[0], "dataJsonSchema"), false);
  const dataJsonSchema = { type: "object", required: ["versions", "total"] };
  host.setHistoryDataSchema(dataJsonSchema);
  assert.deepEqual((await list(hostedWorkspace)).operations, [
    { ...listed.operations[0], dataJsonSchema },
  ]);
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
}

/**
 * On a local workspace the by-id door lists and runs the reads only. A write id is refused before
 * the folder is opened, so `run_operation` stays a read-only tool.
 */
async function localOperations({ tool, refused }, list, folders, rows) {
  const { operations } = await list("alpha");
  assert.deepEqual(
    operations.map((op) => op.operationId).sort(),
    rows
      .filter((row) => !row.writes)
      .map((row) => row.operationId)
      .sort(),
  );
  for (const op of operations) {
    const row = rows.find((row) => row.operationId === op.operationId);
    assert.deepEqual(op.dataJsonSchema, row.dataJsonSchema, op.operationId);
    assert.deepEqual(op.resultJsonSchema, row.resultJsonSchema, op.operationId);
  }
  const read = (
    await tool("run_operation", {
      workspace: "alpha",
      operationId: "documents.read.v1",
      input: { documentId: docId },
    })
  ).structuredContent;
  assert.match(read.result.document.body, /Unique alpha text/);
  // Compile only the trusted local fixture's schemas, never the host's.
  const descriptor = operations.find((op) => op.operationId === read.operationId);
  const validator = new AjvJsonSchemaValidator();
  const data = validator.getValidator(descriptor.dataJsonSchema);
  const envelope = validator.getValidator(descriptor.resultJsonSchema);
  const typed = (await tool("read_document", {
    bundleId: "alpha",
    documentId: docId,
  })).structuredContent;
  assert.ok(data(read.result).valid);
  assert.ok(envelope(typed).valid);
  assert.deepEqual(read.result, typed.data);
  const file = path.join(folders.alpha, docId + ".md");
  const before = await readFile(file, "utf8");
  const writes = [
    ...rows.filter((row) => row.writes).map((row) => row.operationId),
    VERIFY,
  ];
  assert.ok(writes.length > 1);
  for (const operationId of writes)
    await refused(
      "run_operation",
      {
        workspace: "alpha",
        operationId,
        input: { documentId: docId, expectedVersion: "sha256:" + "0".repeat(64) },
      },
      /unknown_operation/,
      "unknown_operation",
    );
  assert.equal(await readFile(file, "utf8"), before);
}

/**
 * Typed tools on a hosted checkout run on its folder under the CLI's checkout rules: a write the
 * checkout holds answers `invalid_input` and writes nothing; one it allows lands for sync to send.
 */
async function hostedCheckoutWrites({ call, tool }, dir) {
  const checkout = path.join(dir, "checkout");
  const held = await call("create_document", {
    bundleId: hostedWorkspace,
    documentId: "conventions/gadget",
    expectAbsent: true,
    frontmatter: { type: "Convention", title: "Gadget", governs: "Gadget" },
    body: "",
  });
  assert.equal(held.isError, true, JSON.stringify(held.structuredContent));
  assert.equal(held.structuredContent.ok, false);
  assert.equal(held.structuredContent.error.code, "invalid_input");
  assert.equal(held.structuredContent.error.writeState, "not_applied");
  await assert.rejects(
    readFile(path.join(checkout, "conventions/gadget.md")),
    { code: "ENOENT" },
  );
  const allowed = (
    await tool("create_document", {
      bundleId: hostedWorkspace,
      documentId: "notes/from-mcp",
      expectAbsent: true,
      frontmatter: { type: "Note", title: "From MCP" },
      body: "Unsent.\n",
    })
  ).structuredContent;
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  // The folder answers reads, so the unsent document is visible at once.
  const read = (
    await tool("read_document", {
      bundleId: hostedWorkspace,
      documentId: "notes/from-mcp",
    })
  ).structuredContent;
  assert.equal(read.data.document.body, "Unsent.\n");
}

/** The operation no door of the app offers: a verification is a person's act. */
const VERIFY = "documents.verify.v1";

/** The library's operation tools, every one of which the app offers. */
const OPERATION_TOOLS = [
  "add_document_link",
  "apply_kind_draft",
  "apply_recipe_evolution",
  "apply_recipe_install",
  "change_kind_field",
  "create_document",
  "delete_document",
  "find_connected_documents",
  "inspect_bundle",
  "inspect_bundle_model",
  "list_bundle_folder",
  "list_views",
  "preview_kind_draft",
  "preview_recipe_evolution",
  "preview_recipe_install",
  "query_document_edges",
  "query_documents",
  "read_bundle_graph",
  "read_document",
  "read_document_history",
  "read_document_relationships",
  "replace_document",
  "search_documents",
  "update_document",
];

/** The library's answer when an operations door is given a recipe path or URL. */
const PLACE_REFUSED =
  "this door names recipes; it does not read a recipe from a path or URL";

/**
 * The recipe tools take recipe names only: the library's operations doors offer no folder source,
 * so a path or URL is refused as an unknown recipe without echoing where it pointed, and a
 * recipe-shaped folder outside the bundle is neither read nor copied in. A built-in recipe still
 * previews.
 */
async function recipeNamesOnly({ call, tool }, dir, bundle) {
  const outside = path.join(dir, "outside-recipe");
  const recipe = new URL("../../../recipes/resource/", import.meta.url);
  await cp(recipe, outside, { recursive: true });
  await cp(recipe, path.join(dir, "home", "outside-recipe"), {
    recursive: true,
  });
  const copied = path.join(bundle, "conventions", "resource.md");
  // Previewed and applied as a client would; the folder never reaches the bundle.
  const preview = await call("preview_recipe_install", { recipe: outside });
  const plan = preview.structuredContent?.data ?? {};
  await call("apply_recipe_install", {
    recipe: outside,
    preparedAt: plan.preparedAt ?? new Date().toISOString(),
    planToken: plan.planToken ?? "sha256:" + "0".repeat(64),
  });
  await assert.rejects(readFile(copied), { code: "ENOENT" });
  const token = "sha256:" + "0".repeat(64);
  const tools = {
    preview_recipe_install: [{}, "recipes.preview-install.v1", false],
    apply_recipe_install: [
      { preparedAt: new Date().toISOString(), planToken: token },
      "recipes.apply-install.v1",
      true,
    ],
    preview_recipe_evolution: [{}, "recipes.preview-evolution.v1", false],
    apply_recipe_evolution: [
      { planToken: token },
      "recipes.apply-evolution.v1",
      true,
    ],
  };
  const references = {
    relative: path.relative(scratch, outside),
    absolute: outside,
    parent: `${path.relative(scratch, bundle)}/../outside-recipe`,
    home: "~/outside-recipe",
    fileUrl: pathToFileURL(outside).href,
    drive: "C:outside-recipe",
  };
  for (const [name, [rest, operationId, writes]] of Object.entries(tools))
    for (const [kind, reference] of Object.entries(references)) {
      const reply = await call(name, { recipe: reference, ...rest });
      const label = `${name} ${kind}`;
      assert.equal(reply.isError, true, label);
      assert.deepEqual(
        reply.structuredContent,
        {
          ok: false,
          operationId,
          error: {
            code: "recipe_not_found",
            message: PLACE_REFUSED,
            retryable: false,
            ...(writes ? { writeState: "not_applied" } : {}),
          },
        },
        label,
      );
      assert.ok(!reply.content[0].text.includes(dir), label);
    }
  await assert.rejects(readFile(copied), { code: "ENOENT" });
  const builtin = (
    await tool("preview_recipe_install", { recipe: "work-tracking" })
  ).structuredContent;
  assert.equal(builtin.ok, true, JSON.stringify(builtin));
  assert.equal(builtin.data.recipe, "work-tracking");
  // A name no source offers is refused without naming a local folder.
  for (const recipe of ["no-such-recipe", "no-such-plugin:recipe"]) {
    const reply = await call("preview_recipe_install", { recipe });
    assert.equal(reply.structuredContent.error.code, "recipe_not_found", recipe);
    assert.ok(!reply.content[0].text.includes(dir), recipe);
  }
}

/**
 * `run_operation` reaches the two recipe previews by id on a local workspace, under the same
 * names-only rule: a path or URL gets one fixed answer whether or not the folder exists, and
 * no reply names the folder. A built-in recipe still previews. Needs `recipeNamesOnly` first.
 */
async function recipeNamesOnlyByRun({ call, tool }, dir, bundle) {
  const kinds = (folder) => ({
    relative: path.relative(scratch, path.join(dir, folder)),
    absolute: path.join(dir, folder),
    parent: `${path.relative(scratch, bundle)}/../${folder}`,
    home: `~/${folder}`,
    fileUrl: pathToFileURL(path.join(dir, folder)).href,
  });
  const existing = kinds("outside-recipe");
  const missing = kinds("missing-recipe");
  for (const operationId of [
    "recipes.preview-install.v1",
    "recipes.preview-evolution.v1",
  ])
    for (const kind of Object.keys(existing)) {
      const replies = [];
      for (const recipe of [existing[kind], missing[kind]]) {
        const reply = await call("run_operation", {
          workspace: "alpha",
          operationId,
          input: { recipe },
        });
        const label = `run_operation ${operationId} ${kind} ${recipe}`;
        assert.equal(reply.isError, true, label);
        assert.equal(
          reply.structuredContent.error.code,
          "recipe_not_found",
          label,
        );
        assert.equal(
          reply.content[0].text,
          `Workspace 'alpha' refused ${operationId} (recipe_not_found): ${PLACE_REFUSED}`,
          label,
        );
        assert.ok(!reply.content[0].text.includes(dir), label);
        replies.push(reply);
      }
      assert.deepEqual(replies[0], replies[1], `${operationId} ${kind}`);
    }
  const builtin = (
    await tool("run_operation", {
      workspace: "alpha",
      operationId: "recipes.preview-install.v1",
      input: { recipe: "work-tracking" },
    })
  ).structuredContent;
  assert.equal(
    builtin.result.recipe,
    "work-tracking",
    JSON.stringify(builtin),
  );
}

/** Check structured errors explicitly: MCP clients may skip validation on isError. */
async function typedAnswers({ call }, tools, mode) {
  const validator = new AjvJsonSchemaValidator();
  const checks = new Map();
  for (const name of OPERATION_TOOLS) {
    assert.equal(tools[name].output?.type, "object", name);
    checks.set(name, validator.getValidator(tools[name].output));
  }
  const read = checks.get("read_document");
  const write = checks.get("update_document");
  const selector = mode === "catalog" ? { bundleId: "alpha" } : {};
  const success = await call("read_document", { ...selector, documentId: docId });
  assert.equal(success.structuredContent.ok, true);
  assert.ok(read(success.structuredContent).valid);
  assert.ok(!read({ ...success.structuredContent, data: {} }).valid);

  const missing = await call("read_document", {
    ...selector,
    documentId: "tasks/none",
  });
  assert.equal(missing.structuredContent.error.code, "document_not_found");
  assert.ok(read(missing.structuredContent).valid);
  const invalid = await call("update_document", selector);
  assert.equal(invalid.structuredContent.error.writeState, "not_applied");
  assert.ok(write(invalid.structuredContent).valid);

  // A selector refusal happens before a write is attempted and has no writeState.
  const refused = await call("update_document", { bundleId: "bad selector" });
  const answer = refused.structuredContent;
  assert.equal(answer.error.code, "invalid_input");
  assert.deepEqual(JSON.parse(refused.content[0].text), answer);
  assert.equal(Object.hasOwn(answer.error, "writeState"), false);
  assert.ok(write(answer).valid);
  assert.ok(!read(answer).valid);
  const withCode = (code) => ({ ...answer, error: { ...answer.error, code } });
  assert.ok(!write(withCode("version_conflict")).valid);
  assert.ok(write(withCode("bundle_unavailable")).valid);
  assert.equal(write(withCode("bundle_not_found")).valid, mode === "catalog");
  if (mode === "catalog") {
    const absent = await call("update_document", { bundleId: "missing" });
    assert.equal(absent.structuredContent.error.code, "bundle_not_found");
    assert.ok(write(absent.structuredContent).valid);
  }
}

/** Refusals the plugin answers as data, beyond the shared journeys. */
async function pluginRefusals({ refused, call }, mode) {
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
    // Since @superbee/cli 0.1.0-pre.7 the reader is documents.read.v1, which names no file.
    /^Could not display Superbee document 'tasks\/missing': The document was not found\.$/,
    "NOT_FOUND",
  );
  const search = await call("search_documents", {
    ...(mode === "catalog" ? { bundleId: "alpha" } : {}),
    query: "alpha",
    limit: 51,
  });
  assert.equal(search.isError, true);
  assert.deepEqual(search.structuredContent, {
    ok: false,
    operationId: "documents.search.v1",
    error: {
      code: "invalid_input",
      message: "The operation input is invalid.",
      retryable: false,
    },
  });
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
    show_document: { docId },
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

  // A document tool's bundleId takes the same selector; the operation answers the rest.
  for (const bundleId of ["Alpha", "bnd_abc", "-alpha", "a".repeat(65)]) {
    const args = { bundleId, query: "alpha" };
    assert.equal(advertised.search_documents(args).valid, false, bundleId);
    const reply = await call("search_documents", args);
    assert.equal(reply.structuredContent.error.code, "invalid_input", bundleId);
  }
  const search = { bundleId: "alpha\t", query: "alpha" };
  await admits("search_documents", search);
  for (const [field, value] of [
    ["limit", 0],
    ["limit", 51],
    ["query", ""],
  ]) {
    const args = { ...search, [field]: value };
    assert.equal(advertised.search_documents(args).valid, false, field);
    const reply = await call("search_documents", args);
    assert.equal(reply.structuredContent.error.code, "invalid_input", field);
  }
  for (const extra of [{ limit: 1 }, { limit: 50 }])
    await admits("search_documents", { ...search, ...extra });
  assert.ok(folders.alpha);
}

/** A catalog that cannot be read is refused as data too. */
async function unreadableCatalog(command, env) {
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
      [],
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

async function exercise(command, dir, host, rows) {
  // The app offers its own tools and one per row the installed library returns.
  const counts = {
    fixed: APP_TOOLS.length + rows.length,
    catalog: CATALOG_TOOLS.length + rows.length,
  };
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
    await run(superbeeBin, ["catalog", "add", label, "--dir", folder], {
      env,
      cwd: dir,
    });
  }
  await run(
    superbeeBin,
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
    ["--dir", folders.alpha, "--actor", actor],
    env,
    async (session) => {
      assert.match(
        (await showDocument(session.tool)).html,
        /Unique alpha text/,
      );
      await pluginRefusals(session, "fixed");
      await recipeNamesOnly(session, dir, folders.alpha);
      const tools = await surface(session.client, counts.fixed);
      await typedAnswers(session, tools, "fixed");
      return tools;
    },
  );
  const catalog = await withClient(
    command,
    ["--actor", actor],
    env,
    async (session) => {
      const tools = await surface(session.client, counts.catalog);
      await typedAnswers(session, tools, "catalog");
      await catalogJourney(session, folders, host);
      await bundleless(session);
      await operations(session, host, folders, rows);
      await hostedCheckoutWrites(session, dir);
      await recipeNamesOnlyByRun(session, dir, folders.alpha);
      await pluginRefusals(session, "catalog");
      await advertisedInputRules(session, folders);
      return tools;
    },
  );
  await unreadableCatalog(command, env);
  const signedOut = { ...env, SUPERBEE_CREDENTIAL_STORE: "file" };
  delete signedOut.SUPERBEE_ACCESS_TOKEN;
  host.requests.length = 0;
  await withClient(
    command,
    [],
    signedOut,
    async ({ tool, refused }) => {
      const listing = (await tool("list_workspaces", { details: true })).structuredContent;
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
    // The installed library's tools table: the source of every document tool the plugin offers.
    const { localOperationTools, openViewWorkspace } = await import(
      pathToFileURL(
        createRequire(path.join(install, "package.json")).resolve(
          "@superbee/cli/view-workspace/v1",
        ),
      ).href
    );
    // The library's rows, all offered. Verify is not among them: a verification is a
    // person's act, and this door's caller is an agent.
    const rows = localOperationTools();
    assert.deepEqual(
      rows.map((row) => row.toolName).sort(),
      OPERATION_TOOLS,
      "operation tools the app offers",
    );
    assert.ok(!rows.some((row) => row.operationId === VERIFY), "no verify row");
    const actual = await exercise(plugin, path.join(scratch, "plugin"), host, rows);
    for (const [mode, tools, own] of [
      ["fixed", actual.fixed, APP_TOOLS],
      ["catalog", actual.catalog, CATALOG_TOOLS],
    ]) {
      assert.deepEqual(
        Object.keys(tools).sort(),
        [...own, ...OPERATION_TOOLS].sort(),
        mode + " tools",
      );
      // Each of the app's own tools that declares an answer also declares the refusal beside it.
      for (const name of own) {
        const output = tools[name].output;
        if (output)
          assert.deepEqual(output.anyOf?.at(-1), REFUSAL_JSON_SCHEMA, `${mode} ${name} refusal`);
      }
      for (const row of rows) {
        const { output, ...contract } = tools[row.toolName];
        assert.deepEqual(output.anyOf[0], row.resultJsonSchema, row.toolName);
        assert.deepEqual(
          contract,
          operationToolContract(row, mode),
          `${mode} ${row.toolName} tool contract`,
        );
      }
    }
    const producerHome = path.join(scratch, "producer-home");
    await mkdir(producerHome, { recursive: true });
    const stored = await producerJourney({
      plugin,
      superbeeBin,
      scratch,
      env: {
        PATH: process.env.PATH,
        HOME: producerHome,
        USERPROFILE: producerHome,
        SUPERBEE_NO_AUTOPULL: "1",
        SUPERBEE_NO_UPDATE_CHECK: "1",
      },
      openViewWorkspace,
    });
    console.log(
      `Agent writes recorded the person as updater and the connected agent as producer, confirmed edits the person in both, on OKF 0.2 and 0.3, in fixed and catalog mode: ${JSON.stringify(stored)}.`,
    );
    console.log(
      `Packed plugin offered its own View and catalog tools and the ${rows.length} operation tools the library lists, none of them verify, with refusal shapes and input rules, and passed workspace routing, pinned edits, bundleless launches, local and hosted operations, held checkout writes and refusals as data.`,
    );
  } finally {
    await host.close();
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
