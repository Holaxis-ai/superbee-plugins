import type { ViewWorkspace } from "@superbee/cli/view-workspace/v1";
import type { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { SEARCH_FACETS, SEARCH_LIMITS } from "@superbee/core/search";
import { z } from "zod";
import { errorText, refusalFrom } from "./refusal.js";

export const SEARCH_DOCUMENTS_TOOL_NAME = "search_documents";
/** A query, exact filter or cursor: the search contract refuses an empty one. */
const nonEmpty = { minLength: 1 };
// The search contract enforces these bounds and words its own refusals; the schema advertises
// them (`meta`) without enforcing them first, so a refusal reads as it always has.
const requestSchema = z
  .object({
    query: z.string().meta(nonEmpty),
    match: z.enum(["auto", "all", "any"]).optional(),
    type: z.string().meta(nonEmpty).optional(),
    tag: z.string().meta(nonEmpty).optional(),
    prefix: z.string().meta(nonEmpty).optional(),
    limit: z
      .number()
      .int()
      .meta({ minimum: 1, maximum: SEARCH_LIMITS.maxRows })
      .optional(),
    cursor: z.string().meta(nonEmpty).optional(),
    facets: z
      .array(z.enum(["type", "tags"]))
      .meta({ maxItems: SEARCH_FACETS.length, uniqueItems: true })
      .optional(),
  })
  .strict();

export function registerSearchTool(
  server: McpServer,
  select: (selector?: string) => Promise<ViewWorkspace>,
  selector?: z.ZodString,
): void {
  server.registerTool(
    SEARCH_DOCUMENTS_TOOL_NAME,
    {
      title: "Search Superbee documents",
      description: `Search current local document text, including unsent edits. Results use the core search contract; cursors require the same unchanged corpus and filters. The query is at most ${SEARCH_LIMITS.maxQueryBytes} UTF-8 bytes and ${SEARCH_LIMITS.maxQueryTerms} terms, type and tag at most ${SEARCH_LIMITS.maxFilterBytes} bytes, and prefix at most ${SEARCH_LIMITS.maxPrefixBytes} bytes.`,
      inputSchema: selector
        ? requestSchema.extend({ workspace: selector })
        : requestSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input): Promise<CallToolResult> => {
      try {
        const { workspace, ...query } = input as z.infer<
          typeof requestSchema
        > & { workspace?: string };
        const result = await (await select(workspace)).search(query);
        const text = JSON.stringify(result);
        return {
          content: [{ type: "text", text }],
          structuredContent: { ...result },
        };
      } catch (error) {
        const text =
          error instanceof Error
            ? errorText(error)
            : "Could not search the selected workspace.";
        return refusalFrom(error, text);
      }
    },
  );
}
