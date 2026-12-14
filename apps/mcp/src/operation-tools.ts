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
import { z } from "zod";

import {
  failureCode,
  failureRetryable,
  refusalOutputSchema,
} from "./refusal.js";

/** How a tool finds its bundle: the one this server was started on, or one from the catalog. */
export type BundleSelection =
  | { readonly fixed: () => Promise<ViewWorkspace> }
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

const fixedErrors = ["invalid_input", "bundle_unavailable"] as const;
const catalogErrors = [...fixedErrors, "bundle_not_found"] as const;

function refused(
  operationId: string,
  code: (typeof catalogErrors)[number],
  message: string,
  retryable = false,
): OperationEnvelope {
  return { ok: false, operationId, error: { code, message, retryable } };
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

/** Workspace selection can fail before the operation runs, so even a write can
 * return a plain error without writeState. The CLI's inline schemas use draft-07
 * tuples (notably in the graph and model), so declare that dialect at the root. */
function outputSchema(
  row: LocalOperationTool,
  bundles: BundleSelection,
): JsonSchemaType {
  const selectionFailure = z.strictObject({
    ok: z.literal(false),
    operationId: z.literal(row.operationId),
    error: refusalOutputSchema.shape.error.extend({
      code: z.enum("fixed" in bundles ? fixedErrors : catalogErrors),
    }),
  });
  const { $schema, ...failure } = z.toJSONSchema(selectionFailure, {
    target: "draft-7",
  });
  return {
    $schema,
    type: "object",
    anyOf: [row.resultJsonSchema, failure],
  } as JsonSchemaType;
}

/** The operation owns validation and refusal wording. Advertise both schemas
 * without a second SDK validation step before or after a write. */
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
    let fixed: ViewWorkspace;
    try {
      fixed = await bundles.fixed();
    } catch (error) {
      return refused(
        operationId,
        "bundle_unavailable",
        "Could not open this server's bundle. Check that its folder is still there and retry.",
        failureRetryable(error),
      );
    }
    if (bundleId === undefined) return fixed;
    const name = fixed.name;
    if (typeof bundleId === "string" && bundleId.trim() === name)
      return fixed;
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

/** Register one tool per row the library lists; returns the names registered. */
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
        outputSchema: fromJsonSchema(outputSchema(row, bundles), unchecked),
        annotations,
      },
      async (args: unknown): Promise<CallToolResult> => {
        const input =
          typeof args === "object" && args !== null && !Array.isArray(args)
            ? (args as Record<string, unknown>)
            : {};
        const { bundleId, ...operationInput } = input;
        const workspace = await workspaceFor(
          bundles,
          row.operationId,
          bundleId,
        );
        if ("ok" in workspace) return answer(workspace);
        return answer(
          await workspace.runOperation(row.operationId, operationInput),
        );
      },
    );
  }
  return rows.map((row) => row.toolName);
}
