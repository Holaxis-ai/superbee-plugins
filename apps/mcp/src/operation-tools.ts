// One typed tool per operation the CLI library offers on a folder: the same names, titles,
// descriptions and input schemas as the hosted service, from the shared tools table. Each call
// runs through `ViewWorkspace.runOperation`, which runs on the workspace's folder and applies a
// hosted checkout's rules; this app adds nothing to what the operation allows or refuses.
import {
  fromJsonSchema,
  type CallToolResult,
  type JsonSchemaType,
  type JsonSchemaValidator,
  type jsonSchemaValidator,
  type McpServer,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import type {
  LocalOperationTool,
  OperationEnvelope,
  ViewWorkspace,
} from "@superbee/cli/view-workspace/v1";
import path from "node:path";
import { z } from "zod";

import { failureCode, failureRetryable } from "./refusal.js";

/** How a tool finds its bundle: the one this server was started on, or one from the catalog. */
export type BundleSelection =
  | { readonly fixed: ViewWorkspace }
  | {
      readonly open: (selector: string) => Promise<ViewWorkspace>;
      readonly selector: z.ZodType<string>;
      readonly selectorJsonSchema: Record<string, unknown>;
    };

/**
 * The hints a client may act on, from the operation's own facts: a tool that does not write is
 * read-only, never destructive and idempotent; a write takes whether it is destructive or
 * idempotent from its operation. A row whose read-only hint disagrees with `writes` is refused.
 */
export function operationAnnotations(row: LocalOperationTool): ToolAnnotations {
  if (row.annotations.readOnlyHint === row.writes)
    throw new Error(
      `The operation tools table disagrees with itself about whether ${row.operationId} writes.`,
    );
  return row.writes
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
      };
}

function refused(
  operationId: string,
  code: string,
  message: string,
  retryable = false,
): OperationEnvelope {
  return { ok: false, operationId, error: { code, message, retryable } };
}

/**
 * The recipe operations. Some library versions resolve a `recipe` value that looks like a path
 * as a folder on disk, which would let a tool read outside its bundle, so this app accepts
 * recipe names only and keeps local paths out of their refusals.
 */
const RECIPE_OPERATIONS: ReadonlyMap<string, { readonly writes: boolean }> =
  new Map([
    ["recipes.preview-install.v1", { writes: false }],
    ["recipes.apply-install.v1", { writes: true }],
    ["recipes.preview-evolution.v1", { writes: false }],
    ["recipes.apply-evolution.v1", { writes: true }],
  ]);

/** A source plugin's recipe, `plugin:recipe`: the one named form with a colon. */
const PLUGIN_RECIPE = /^[a-z][a-z0-9-]{1,63}:[a-z][a-z0-9-]{1,63}$/;

/**
 * A path or URL rather than a name: a separator of either kind, a leading `.` or `~`, a drive
 * letter, an absolute path, or any scheme other than the `plugin:recipe` form.
 */
export function recipeLooksLikePath(value: string): boolean {
  const ref = value.trim();
  return (
    ref.includes("/") ||
    ref.includes("\\") ||
    ref.startsWith(".") ||
    ref.startsWith("~") ||
    /^[A-Za-z]:/.test(ref) ||
    path.isAbsolute(ref) ||
    path.win32.isAbsolute(ref) ||
    /^file:/i.test(ref) ||
    (ref.includes(":") && !PLUGIN_RECIPE.test(ref))
  );
}

/** The contract's own wording, for the codes whose library message may name where it looked. */
const RECIPE_MESSAGES: Readonly<Record<string, string>> = {
  recipe_not_found: "No recipe source here offers that recipe.",
  recipe_invalid: "The recipe cannot be read, or cannot target this bundle.",
};

/** An absolute or home-relative local path, or a `file:` URL, anywhere in a message. */
const LOCAL_PATH =
  /(?:^|[\s'"`(=,:])(?:\/[^\s/'"`]|~[\\/]|[A-Za-z]:[\\/]|\\\\)|file:/i;

function refusedRecipePath(
  operationId: string,
  writes: boolean,
): OperationEnvelope {
  return {
    ok: false,
    operationId,
    error: {
      code: "recipe_not_found",
      message: `${RECIPE_MESSAGES.recipe_not_found} Name a recipe; this server does not read a recipe from a path or URL.`,
      retryable: false,
      ...(writes ? { writeState: "not_applied" } : {}),
    },
  };
}

/** A recipe refusal without the library's wording where that wording could name a local path. */
function withoutLocalPaths(envelope: OperationEnvelope): OperationEnvelope {
  if (envelope.ok) return envelope;
  const fixed =
    RECIPE_MESSAGES[envelope.error.code] ??
    (LOCAL_PATH.test(envelope.error.message)
      ? "The recipe operation was refused. Its details are withheld because they named a local path."
      : undefined);
  return fixed === undefined
    ? envelope
    : { ...envelope, error: { ...envelope.error, message: fixed } };
}

/** The envelope as hosted answers it: data in `structuredContent`, repeated as JSON text. */
function answer(envelope: OperationEnvelope): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(envelope) }],
    structuredContent: envelope as unknown as Record<string, unknown>,
    isError: !envelope.ok,
  };
}

/** The advertised input: the contract's own schema plus `bundleId`. */
function inputSchema(
  row: LocalOperationTool,
  bundles: BundleSelection,
): JsonSchemaType {
  const schema = row.inputJsonSchema as Record<string, unknown>;
  const properties = (schema.properties ?? {}) as Record<string, unknown>;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const bundleId =
    "fixed" in bundles
      ? {
          type: "string",
          description:
            "Optional: this server serves one bundle. Leave it out, or pass that bundle's name.",
        }
      : {
          ...bundles.selectorJsonSchema,
          description:
            "The bundle: an exact catalog ID or label from list_workspaces.",
        };
  return {
    ...schema,
    type: "object",
    properties: { bundleId, ...properties },
    ...("fixed" in bundles
      ? required.length > 0
        ? { required }
        : {}
      : { required: ["bundleId", ...required] }),
  } as JsonSchemaType;
}

/**
 * The SDK checks nothing before the call: the operation parses its own input and words its own
 * `invalid_input`, as on hosted. The advertised schema is that input's.
 */
const unchecked: jsonSchemaValidator = {
  getValidator:
    <T>(): JsonSchemaValidator<T> =>
    (input) => ({ valid: true, data: input as T, errorMessage: undefined }),
};

async function workspaceFor(
  bundles: BundleSelection,
  operationId: string,
  bundleId: unknown,
): Promise<ViewWorkspace | OperationEnvelope> {
  if ("fixed" in bundles) {
    if (bundleId === undefined) return bundles.fixed;
    const name = bundles.fixed.name;
    if (typeof bundleId === "string" && bundleId.trim() === name)
      return bundles.fixed;
    return refused(
      operationId,
      "invalid_input",
      `This server serves one bundle, '${name}'; bundleId names another. Leave bundleId out.`,
    );
  }
  const selector = bundles.selector.safeParse(bundleId);
  if (!selector.success)
    return refused(
      operationId,
      "invalid_input",
      "bundleId must be an exact catalog ID or label: call list_workspaces.",
    );
  try {
    return await bundles.open(selector.data);
  } catch (error) {
    const notFound = failureCode(error, "RUNTIME") === "NOT_FOUND";
    return refused(
      operationId,
      notFound ? "bundle_not_found" : "bundle_unavailable",
      `Could not open bundle '${selector.data}'. Call list_workspaces and retry with an available exact ID or label.`,
      failureRetryable(error),
    );
  }
}

/** Register one tool per row; returns the names registered. */
export function registerLocalOperationTools(
  server: McpServer,
  rows: readonly LocalOperationTool[],
  bundles: BundleSelection,
): string[] {
  for (const row of rows) {
    const annotations = operationAnnotations(row);
    server.registerTool(
      row.toolName,
      {
        title: row.title,
        description: row.description,
        inputSchema: fromJsonSchema(inputSchema(row, bundles), unchecked),
        annotations,
      },
      async (args: unknown): Promise<CallToolResult> => {
        const input =
          typeof args === "object" && args !== null && !Array.isArray(args)
            ? (args as Record<string, unknown>)
            : {};
        const { bundleId, ...operationInput } = input;
        const recipe = RECIPE_OPERATIONS.get(row.operationId);
        // Refused before any bundle opens or the library runs, so nothing outside it is read.
        if (
          recipe &&
          typeof operationInput.recipe === "string" &&
          recipeLooksLikePath(operationInput.recipe)
        )
          return answer(refusedRecipePath(row.operationId, recipe.writes));
        const workspace = await workspaceFor(bundles, row.operationId, bundleId);
        if ("ok" in workspace) return answer(workspace);
        const envelope = await workspace.runOperation(
          row.operationId,
          operationInput,
        );
        return answer(recipe ? withoutLocalPaths(envelope) : envelope);
      },
    );
  }
  return rows.map((row) => row.toolName);
}
