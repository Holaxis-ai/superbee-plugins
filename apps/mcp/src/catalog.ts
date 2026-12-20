import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, CallToolResult } from "@modelcontextprotocol/server";
import { stripHostText } from "@superbee/core";
import {
  MAX_WORKSPACE_CATALOG_PAGE,
  WORKSPACE_HOMES,
  type ViewWorkspaceCatalog,
} from "@superbee/cli/view-workspace/v1";
import { z } from "zod";
import { registerOperationTools } from "./operations.js";
import { okOrRefusal, refusalFrom } from "./refusal.js";

const WORKSPACE_ID_PATTERN = /^bnd_[0-9a-f]{32}$/;
const WORKSPACE_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

const workspaceSummarySchema = z
  .object({
    id: z.string().regex(WORKSPACE_ID_PATTERN),
    label: z
      .string()
      .regex(WORKSPACE_LABEL_PATTERN)
      .refine((value) => !value.startsWith("bnd_")),
    displayName: z.string().trim().min(1).max(200).optional(),
    available: z.boolean().optional(),
    home: z.enum(WORKSPACE_HOMES).optional(),
  })
  .strict();

/** Text from the host's side of a listing, as `stripHostText` makes it safe to show; empty is refused. */
const hostText = (max: number) =>
  z
    .string()
    .transform((value) => stripHostText(value, max))
    .pipe(z.string().min(1));
/** Text that must already be plain (an id, a command): refused, never cut or rewritten, when it is not. */
const plainText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => stripHostText(value, max) === value);

const reachableWorkspaceSchema = z
  .object({
    id: plainText(256),
    name: hostText(200),
    home: z.enum(WORKSPACE_HOMES),
    location: hostText(200),
    command: plainText(400),
  })
  .strict();

/** At most this many reachable workspaces with no folder here, and notes, are listed. */
export const MAX_REACHABLE_WORKSPACES = 50;
const MAX_REACHABLE_NOTES = 10;

const listWorkspacesOutputSchema = z.object({
  workspaces: z.array(workspaceSummarySchema),
  shown: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  truncated: z.boolean(),
  reachable: z
    .array(reachableWorkspaceSchema)
    .max(MAX_REACHABLE_WORKSPACES)
    .optional(),
  reachable_notes: z.array(z.string()).max(MAX_REACHABLE_NOTES).optional(),
});

function normalizeWorkspaceSummaries(
  listed: readonly z.infer<typeof workspaceSummarySchema>[],
) {
  const workspaces = listed
    .map((entry) => {
      const parsed = workspaceSummarySchema.parse(entry);
      if (parsed.displayName && /[\\/]/.test(parsed.displayName)) {
        const { displayName: _omitted, ...safe } = parsed;
        return safe;
      }
      return parsed;
    })
    .sort(
      (left, right) =>
        left.label.localeCompare(right.label) ||
        left.id.localeCompare(right.id),
    );
  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const workspace of workspaces) {
    if (ids.has(workspace.id) || labels.has(workspace.label)) {
      throw new Error("workspace resolver returned ambiguous identities");
    }
    ids.add(workspace.id);
    labels.add(workspace.label);
  }
  return workspaces;
}

// A label's middle and last characters, as WORKSPACE_LABEL_PATTERN spells them.
const MID = "[a-z0-9._-]";
const END = "[a-z0-9]";
/**
 * An exact catalog ID, or a label that does not start with `bnd_`, around optional whitespace (the
 * selector is trimmed). One pattern so the advertised schema carries the rule it enforces. It has
 * no lookahead, which RE2-based validators cannot compile: a label is split by how much of `bnd_`
 * it starts with, and each branch keeps the label's 64-character bound.
 */
const WORKSPACE_SELECTOR_PATTERN = new RegExp(
  "^\\s*(?:" +
    [
      WORKSPACE_ID_PATTERN.source.slice(1, -1),
      `[ac-z0-9](?:${MID}{0,62}${END})?`,
      `b(?:[a-mo-z0-9]|[a-mo-z0-9._-]${MID}{0,61}${END})?`,
      `bn(?:[a-ce-z0-9]|[a-ce-z0-9._-]${MID}{0,60}${END})?`,
      `bnd(?:${END}|[a-z0-9.-]${MID}{0,59}${END})?`,
    ].join("|") +
    ")\\s*$",
);

export const workspaceSelectorSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(
    WORKSPACE_SELECTOR_PATTERN,
    "workspace must be an exact catalog ID or label",
  );

/** The selector rule as JSON Schema, for tools whose input schema is not a zod schema. */
export const workspaceSelectorJsonSchema: Record<string, unknown> = (() => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(
    workspaceSelectorSchema,
    { io: "input" },
  ) as Record<string, unknown>;
  return schema;
})();

export function registerCatalogTools(
  server: McpServer,
  catalog: ViewWorkspaceCatalog,
) {
  registerOperationTools(server, catalog, workspaceSelectorSchema);
  registerAppTool(
    server,
    "list_workspaces",
    {
      title: "List Superbee workspaces",
      description:
        "List registered Superbee workspace IDs and labels without opening folders. Pass an ID or label as bundleId to document tools or workspace to View tools. Set details to true to check availability, names and homes and find reachable hosted bundles without a local folder. These extra checks may take longer.",
      inputSchema: z.object({ details: z.boolean().optional() }).strict(),
      outputSchema: okOrRefusal(listWorkspacesOutputSchema),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { visibility: ["model"] } },
    },
    async ({ details }): Promise<CallToolResult> => {
      try {
        const listed = details ? await catalog.list() : await catalog.registrations();
        const workspaces = normalizeWorkspaceSummaries(listed);
        const page = workspaces.slice(0, MAX_WORKSPACE_CATALOG_PAGE);
        // Best effort: a failure here never hides the folders, and a malformed entry is dropped.
        const listing = details ? await catalog.reachable().catch(() => undefined) : undefined;
        const reachable = (listing?.workspaces ?? [])
          .flatMap((entry) => {
            const parsed = reachableWorkspaceSchema.safeParse(entry);
            return parsed.success ? [parsed.data] : [];
          })
          .slice(0, MAX_REACHABLE_WORKSPACES);
        const notes = (listing?.notes ?? [])
          .map((note) => stripHostText(String(note), 400))
          .filter(Boolean)
          .slice(0, MAX_REACHABLE_NOTES);
        let text =
          workspaces.length === 0
            ? "No Superbee workspaces are registered in this user's private catalog."
            : `Found ${workspaces.length} registered Superbee workspace(s); showing ${page.length}.`;
        if (!details) {
          text += " Use details: true to check availability and discover hosted bundles.";
        } else if (reachable.length > 0) {
          text += ` ${reachable.length} more can be reached but have no folder here. Each includes a checkout command.`;
        }
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            workspaces: page,
            shown: page.length,
            total: workspaces.length,
            truncated: page.length < workspaces.length,
            ...(reachable.length > 0 ? { reachable } : {}),
            ...(notes.length > 0 ? { reachable_notes: notes } : {}),
          },
        };
      } catch (error) {
        return refusalFrom(
          error,
          "Could not list Superbee workspaces because the private workspace catalog is unavailable or invalid.",
        );
      }
    },
  );
}
