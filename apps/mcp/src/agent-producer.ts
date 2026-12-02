// The connected agent, recorded as the content producer of the writes it makes for the person.
// The only source is the MCP `initialize` clientInfo, which the client names itself, so the value
// is rebuilt here and never passed through: `<name>/<version>`, lowercase ASCII, bounded.
import type { Implementation } from "@modelcontextprotocol/server";

/** The one producer for a client that gives no usable name. Agent-shaped, never a person. */
export const UNNAMED_AGENT = "unnamed-agent/unknown";

const MAX_NAME = 64;
const MAX_VERSION = 32;
const MAX_INPUT = 256;

// A host assigns `agent/`, `app/`, `connection/`, `mcp/` and `superbee/` producers itself.
const HOST_NAMES = new Set(["agent", "app", "connection", "mcp", "superbee"]);
// A name that reads as a person or a process (`human:x` arrives as `human-x`) is never taken.
const IDENTITY_KIND = /^(?:human|process)(?:-|$)/;

function trimEnds(value: string, ends: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && ends.includes(value[start]!)) start++;
  while (end > start && ends.includes(value[end - 1]!)) end--;
  return value.slice(start, end);
}

/**
 * Lowercase ASCII from `allowed`; every other run collapses to one `-`. Accents are dropped first
 * so `Café` reads `cafe`. The name keeps no `.`, so it never takes the `host.name/...` shape a host
 * derives from a verified client id.
 */
function slug(value: unknown, allowed: RegExp, max: number): string {
  if (typeof value !== "string") return "";
  const folded = value
    .slice(0, MAX_INPUT)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(allowed, "-")
    .replace(/-{2,}/g, "-");
  return trimEnds(trimEnds(folded, "-.").slice(0, max), "-.");
}

/** `<name>/<version>` from the client's own clientInfo, or {@link UNNAMED_AGENT}. */
export function agentProducer(client: Partial<Implementation> | undefined): string {
  const name = slug(client?.name, /[^a-z0-9-]+/g, MAX_NAME);
  if (!name || HOST_NAMES.has(name) || IDENTITY_KIND.test(name)) return UNNAMED_AGENT;
  const version = slug(client?.version, /[^a-z0-9.-]+/g, MAX_VERSION) || "unknown";
  return `${name}/${version}`;
}
