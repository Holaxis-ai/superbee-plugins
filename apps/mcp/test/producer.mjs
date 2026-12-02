// Who a write is recorded as. The configured actor is the person; a write the agent makes through
// a tool records the connected agent as its content producer, rebuilt from the client's own
// `initialize` clientInfo; an edit the person confirms in the View shell records the person in both.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";

const person = "human:pat";
const docId = "items/shared";
const viewId = "views-registry/editor";
// What a host that renders MCP Apps declares at initialize; the View shell runs in such a host.
export const appShellClient = {
  capabilities: { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } },
};
const shellTools = ["authorize_durable_view", "prepare_view_action", "finish_view_action"];

async function bundle(folder, okf) {
  const files = {
    "index.md": `---\nokf_version: '${okf}'\n---\n# Producer fixture\n`,
    "conventions/item.md":
      "---\ntype: Convention\ntitle: Item\ngoverns: Item\npath: items/\nfields:\n  required: [title, stage]\n  values:\n    stage: [todo, done]\n---\n",
    [docId + ".md"]: "---\ntype: Item\ntitle: Shared\nstage: todo\n---\nShared text.\n",
    "items/other.md": "---\ntype: Item\ntitle: Other\nstage: todo\n---\nOther text.\n",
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

/** The two attributions a write leaves, read from the file as stored. */
async function recorded(folder, id) {
  const text = await readFile(path.join(folder, id + ".md"), "utf8");
  // Values here hold no spaces, so a long one is folded onto the next line whole (`by: >-`).
  const scalar = (match) =>
    match && (match[1] === ">-" ? match[2] : match[1]).trim().replace(/^'(.*)'$/, "$1");
  return {
    updater: scalar(text.match(/^superbee_updated_by: (.+)\n(.*)/m)),
    producer: scalar(text.match(/^generated:\n(?: {2}.+\n)*? {2}by: (.+)\n(.*)/m)),
  };
}

async function connect(plugin, args, env, clientInfo, cwd, options = appShellClient) {
  const client = new Client(clientInfo, options);
  await client.connect(
    new StdioClientTransport({ command: plugin, args, cwd, env, stderr: "inherit" }),
  );
  const tool = async (name, input = {}) => {
    const reply = await client.callTool({ name, arguments: input });
    assert.ok(!reply.isError, name + ": " + JSON.stringify(reply.content));
    return reply;
  };
  return { client, tool };
}

async function version(tool, id = docId, bundleId) {
  return (
    await tool("read_document", { ...(bundleId && { bundleId }), documentId: id })
  ).structuredContent.data.version;
}

async function agentWrite(tool, id = docId, bundleId, note = "agent") {
  await tool("update_document", {
    ...(bundleId && { bundleId }),
    documentId: id,
    expectedVersion: await version(tool, id, bundleId),
    setFields: { note },
  });
}

/** A field change the person confirms in the trusted View shell. */
async function confirmedEdit(tool, workspace) {
  const where = workspace ? { workspace } : {};
  const { launchId } = (await tool("show_view", { ...where, viewId })).structuredContent.launch;
  await tool("authorize_durable_view", { launchId });
  const read = (
    await tool("read_document", { ...(workspace && { bundleId: workspace }), documentId: docId })
  ).structuredContent.data;
  const prepared = (
    await tool("prepare_view_action", {
      launchId,
      requestId: "confirmed",
      action: {
        kind: "document.set-field",
        docId,
        field: "stage",
        value: read.document.frontmatter.stage === "done" ? "todo" : "done",
        expectedVersion: read.version,
      },
    })
  ).structuredContent.result;
  assert.equal(prepared.status, "prepared", JSON.stringify(prepared));
  assert.equal(prepared.confirmation.actor, person, "the confirmation names the person");
  const finished = (
    await tool("finish_view_action", {
      launchId,
      approvalToken: prepared.approvalToken,
      decision: "commit",
    })
  ).structuredContent.result;
  assert.equal(finished.status, "committed");
  await tool("close_durable_view", { launchId });
}

/** The forms a producer may never take: a person, a process, or an identity a host assigns. */
function assertAgentShaped(value, label) {
  assert.match(value, /^[a-z0-9-]{1,64}\/[a-z0-9.-]{1,32}$/, label);
  assert.doesNotMatch(value, /^(human|process)/i, label);
  assert.doesNotMatch(value, /^(agent|app|connection|mcp|superbee)\//, label);
}

/**
 * @param {{ plugin: string, referenceBin: string, scratch: string, env: Record<string, string>,
 *   openViewWorkspace: Function }} context
 */
export async function producerJourney({ plugin, referenceBin, scratch, env, openViewWorkspace }) {
  const root = path.join(scratch, "producer");
  const stored = {};

  // Agent writes and a confirmed edit, on each edition that records a content producer.
  for (const okf of ["0.2", "0.3"]) {
    const folder = path.join(root, "okf-" + okf);
    await bundle(folder, okf);
    const { client, tool } = await connect(
      plugin,
      ["--dir", folder, "--actor", person],
      env,
      { name: "Claude Desktop", version: "1.2.3" },
      root,
    );
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      assert.ok(!names.includes("verify_document"), "verify_document is not offered");
      await assert.rejects(
        client.callTool({ name: "verify_document", arguments: { documentId: docId } }),
        /verify_document not found/,
      );

      await agentWrite(tool);
      stored[okf] = { agent: await recorded(folder, docId) };
      assert.deepEqual(
        stored[okf].agent,
        { updater: person, producer: "claude-desktop/1.2.3" },
        `OKF ${okf} agent update`,
      );
      await tool("create_document", {
        documentId: "notes/created",
        expectAbsent: true,
        frontmatter: { type: "Note", title: "Created" },
        body: "Created by the agent.\n",
      });
      assert.deepEqual(
        await recorded(folder, "notes/created"),
        { updater: person, producer: "claude-desktop/1.2.3" },
        `OKF ${okf} agent create`,
      );
      // A Kind the agent drafts for the Note it created is recorded the same way.
      const draft = (await tool("preview_kind_draft", { kind: "Note" })).structuredContent.data;
      const applied = (
        await tool("apply_kind_draft", { kind: "Note", planToken: draft.planToken })
      ).structuredContent.data;
      stored[okf].kindDraft = await recorded(folder, applied.documentId);
      assert.deepEqual(
        stored[okf].kindDraft,
        { updater: person, producer: "claude-desktop/1.2.3" },
        `OKF ${okf} agent Kind draft`,
      );
      const { launchId } = (
        await tool("show_view", {
          mode: "transient",
          title: "Saved by the agent",
          html: "<!doctype html><title>Saved by the agent</title>",
          access: "bundle-read",
        })
      ).structuredContent.launch;
      await tool("authorize_durable_view", { launchId });
      await tool("save_transient_view", { launchId, viewId: "views-registry/saved" });
      assert.equal(
        (await recorded(folder, "views-registry/saved")).producer,
        "claude-desktop/1.2.3",
        `OKF ${okf} View save`,
      );

      await confirmedEdit(tool);
      stored[okf].confirmed = await recorded(folder, docId);
      assert.deepEqual(
        stored[okf].confirmed,
        { updater: person, producer: person },
        `OKF ${okf} confirmed edit`,
      );
    } finally {
      await client.close();
    }
  }

  // A client names itself; whatever it sends, the producer stays agent-shaped and never a person.
  const folder = path.join(root, "okf-0.3");
  const hostile = [
    [{ name: "claude-ai", version: "0.1.0" }, "claude-ai/0.1.0"],
    [{ name: "human:mallory", version: "1" }, "unnamed-agent/unknown"],
    [{ name: "HUMAN:x", version: "1" }, "unnamed-agent/unknown"],
    [{ name: "Human", version: "1" }, "unnamed-agent/unknown"],
    [{ name: "agent/x", version: "1" }, "agent-x/1"],
    [{ name: "mcp", version: "unverified-client" }, "unnamed-agent/unknown"],
    [{ name: "process:superbee-hosted", version: "1" }, "unnamed-agent/unknown"],
    [{ name: "claude.ai", version: "1" }, "claude-ai/1"],
    [{ name: "a".repeat(5000), version: "9".repeat(5000) }, "a".repeat(64) + "/" + "9".repeat(32)],
    [{ name: "Клод", version: "1" }, "unnamed-agent/unknown"],
    [{ name: "Café Agent", version: "2.0 beta/../human:x" }, "cafe-agent/2.0-beta-..-human-x"],
    [{ name: "", version: "" }, "unnamed-agent/unknown"],
    [{ name: "codex-mcp-client", version: "" }, "codex-mcp-client/unknown"],
  ];
  for (const [clientInfo, expected] of hostile) {
    const { client, tool } = await connect(
      plugin,
      ["--dir", folder, "--actor", person],
      env,
      clientInfo,
      root,
    );
    try {
      await agentWrite(tool, docId, undefined, "first");
      const { updater, producer } = await recorded(folder, docId);
      const label = JSON.stringify(clientInfo).slice(0, 80);
      assert.equal(updater, person, label);
      assert.equal(producer, expected, label);
      assertAgentShaped(producer, label);
      await agentWrite(tool, docId, undefined, "second");
    } finally {
      await client.close();
    }
  }

  // The library refuses a producer that names a person before anything is written.
  const before = await readFile(path.join(folder, docId + ".md"), "utf8");
  for (const producer of ["human:mallory", "HUMAN:x", "Acme Agent"])
    await assert.rejects(
      openViewWorkspace("directory", folder, { actor: person, producer }),
      producer + " is refused at open",
    );
  assert.equal(await readFile(path.join(folder, docId + ".md"), "utf8"), before);

  // A client with no MCP Apps shell has no person to confirm: the shell tools are not listed to it
  // and refuse if called, so the agent cannot confirm its own edit. A shell host has them, and
  // `confirmedEdit` above uses them through one.
  for (const options of [{}, appShellClient]) {
    const shell = options === appShellClient;
    const { client } = await connect(
      plugin,
      ["--dir", folder, "--actor", person],
      env,
      { name: "plain-agent", version: "1" },
      root,
      options,
    );
    try {
      const listed = (await client.listTools()).tools.map((t) => t.name);
      const { launchId } = (await client.callTool({ name: "show_view", arguments: { viewId } }))
        .structuredContent.launch;
      for (const name of shellTools) {
        assert.equal(listed.includes(name), shell, name + " listed only to a shell host");
        if (!shell)
          await assert.rejects(
            client.callTool({ name, arguments: { launchId } }),
            new RegExp(name + " disabled"),
          );
      }
    } finally {
      await client.close();
    }
  }
  assert.equal(await readFile(path.join(folder, docId + ".md"), "utf8"), before);

  // Two connections at once, each with its own client: each write records its own agent.
  const [first, second] = await Promise.all([
    connect(plugin, ["--dir", folder, "--actor", person], env, { name: "first-agent", version: "1" }, root),
    connect(plugin, ["--dir", folder, "--actor", person], env, { name: "second-agent", version: "2" }, root),
  ]);
  try {
    for (const round of ["one", "two"]) {
      await Promise.all([
        agentWrite(first.tool, docId, undefined, round),
        agentWrite(second.tool, "items/other", undefined, round),
      ]);
      assert.equal((await recorded(folder, docId)).producer, "first-agent/1");
      assert.equal((await recorded(folder, "items/other")).producer, "second-agent/2");
    }
  } finally {
    await Promise.all([first.client.close(), second.client.close()]);
  }

  // Catalog mode: each workspace the connection opens records that connection's agent.
  const home = path.join(root, "home");
  await mkdir(home, { recursive: true });
  const catalogEnv = { ...env, HOME: home, USERPROFILE: home };
  await run(referenceBin, ["catalog", "add", "producer", "--dir", folder], catalogEnv, root);
  const catalog = await connect(
    plugin,
    ["--actor", person],
    catalogEnv,
    { name: "codex-mcp-client", version: "0.63.0" },
    root,
  );
  try {
    await agentWrite(catalog.tool, docId, "producer");
    assert.deepEqual(await recorded(folder, docId), {
      updater: person,
      producer: "codex-mcp-client/0.63.0",
    });
    await confirmedEdit(catalog.tool, "producer");
    assert.deepEqual(await recorded(folder, docId), { updater: person, producer: person });
  } finally {
    await catalog.client.close();
  }
  return stored;
}

async function run(command, args, env, cwd) {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  await promisify(execFile)(command, args, { env, cwd });
}
