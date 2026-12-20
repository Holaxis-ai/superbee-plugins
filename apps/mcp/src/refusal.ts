// A refusal a program can read: the same sentence an agent reads, plus its code and whether the
// same call may succeed later. Codes are passed through where one exists: the host's code when a
// hosted operation refused, the CLI resolver's stop or failure code. Where none does, this app
// assigns one: USAGE, NOT_FOUND or RUNTIME from the CLI's failure taxonomy, NOT_FOUND for a missing
// file, and "refused" for a host refusal that names no code.
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";

export const WORKSPACE_RECOVERY =
  "Call list_workspaces with details set to true, then retry with an available workspace's exact ID or label.";

/** A failure code as the CLI's error taxonomy spells it; any other code is not passed on. */
export const FAILURE_CODE = /^[A-Z][A-Z_]{1,31}$/;
/** A missing file or folder: the CLI's NOT_FOUND. */
const MISSING_FILE_CODES = new Set(["ENOENT", "ENOTDIR"]);
/** A system or library code (`EACCES`, `ERR_*`, `UND_ERR_*`): never part of the contract. */
const SYSTEM_CODE = /^(?:E[A-Z0-9]+|ERR_[A-Z0-9_]*|UND_ERR_[A-Z0-9_]*)$/;

export const refusalOutputSchema = z
  .object({
    error: z
      .object({
        code: z.string(),
        message: z.string(),
        retryable: z.boolean(),
      })
      .strict(),
  })
  .strict();

/**
 * A tool's advertised answer: its ok shape or the refusal shape. Some clients check
 * `structuredContent` against the advertised schema even on an error result, so a refusal must fit.
 */
export function okOrRefusal<T extends z.ZodType>(ok: T) {
  return z.union([ok, refusalOutputSchema]);
}

/** A refusal this server raises itself, with its CLI failure code. */
export class Refused extends Error {
  readonly code: string;
  readonly details: { readonly retryable: boolean };
  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.name = "Refused";
    this.code = code;
    this.details = { retryable };
  }
}

export function refusal(
  text: string,
  code: string,
  retryable = false,
): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
    structuredContent: { error: { code, message: text, retryable } },
  };
}

/** The code an error carries in the CLI's spelling, as a refusal's text shows it. */
export function shownCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && FAILURE_CODE.test(code) ? code : undefined;
}

/**
 * An error's code as a refusal's data carries it: its CLI failure code, NOT_FOUND for a missing
 * file, or `fallback` when it has none or only a system or library code.
 */
export function failureCode(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code !== "string") return fallback;
  if (MISSING_FILE_CODES.has(code)) return "NOT_FOUND";
  if (SYSTEM_CODE.test(code) || !FAILURE_CODE.test(code)) return fallback;
  return code;
}

/** The CLI's retry flag on an error (`details.retryable`). */
export function failureRetryable(error: unknown): boolean {
  return (
    (error as { details?: { retryable?: unknown } } | null)?.details
      ?.retryable === true
  );
}

/** An error's own message, as the SDK words a thrown tool error. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A caught error as a refusal with the given text: the error's own CLI code, USAGE for input this
 * server's schemas or the search contract refused, otherwise `fallback`.
 */
export function refusalFrom(
  error: unknown,
  text: string,
  fallback = "RUNTIME",
): CallToolResult {
  const code = failureCode(
    error,
    error instanceof z.ZodError ||
      (error as { name?: unknown } | null)?.name === "SearchInputError"
      ? "USAGE"
      : fallback,
  );
  return refusal(text, code, failureRetryable(error));
}

/** Run a tool's work; a thrown error becomes a refusal with the same text the SDK would show. */
export async function attempt(
  work: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    return refusalFrom(error, errorText(error));
  }
}
