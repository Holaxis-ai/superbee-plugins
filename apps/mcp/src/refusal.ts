// A refusal a program can read: the same sentence an agent reads, plus its code and whether the
// same call may succeed later. Codes are passed through, never minted here: the host's code when a
// hosted operation refused, the CLI resolver's stop or failure code, or a code from the CLI's
// failure taxonomy (USAGE, NOT_FOUND, RUNTIME) where this server refuses on its own.
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";

/** A failure code as the CLI's error taxonomy spells it; any other code is not passed on. */
export const FAILURE_CODE = /^[A-Z][A-Z_]{1,31}$/;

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

/** The CLI failure code an error carries, if it carries one. */
export function failureCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && FAILURE_CODE.test(code) ? code : undefined;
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
  const code =
    failureCode(error) ??
    (error instanceof z.ZodError ||
    (error as { name?: unknown } | null)?.name === "SearchInputError"
      ? "USAGE"
      : fallback);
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
