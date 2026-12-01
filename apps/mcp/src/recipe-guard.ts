// Every app door that can reach a recipe operation runs it through `guardRecipeOperation`: the
// typed recipe tools and `run_operation`. Some library versions resolve a `recipe` value that
// looks like a path as a folder on disk, which would let a tool read outside its bundle, so the
// app accepts recipe names only and keeps local paths out of these operations' refusals.
import path from "node:path";

/** The recipe operations, and whether each has a write state to report. */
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
function looksLikePath(value: string): boolean {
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

/** A refusal as both doors carry it: code, message, retryable, and any details. */
export type RecipeRefusal = {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
} & Readonly<Record<string, unknown>>;

/** How one door builds, reads and rewrites its own answer. */
export interface RecipeDoor<R> {
  refuse(refusal: RecipeRefusal): R;
  refusalOf(answer: R): RecipeRefusal | undefined;
  withRefusal(answer: R, refusal: RecipeRefusal): R;
}

/**
 * Run `run` unless `operationId` is a recipe operation whose `recipe` is a path or URL: that is
 * refused as an unknown recipe before anything runs, so nothing outside the bundle is read. A
 * recipe operation's refusal keeps the contract's wording wherever the library's could name a
 * local path. Any other operation runs unchanged.
 */
export async function guardRecipeOperation<R>(
  operationId: string,
  input: unknown,
  run: () => Promise<R>,
  door: RecipeDoor<R>,
): Promise<R> {
  const recipe = RECIPE_OPERATIONS.get(operationId);
  if (!recipe) return run();
  const reference =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>).recipe
      : undefined;
  if (typeof reference === "string" && looksLikePath(reference))
    return door.refuse({
      code: "recipe_not_found",
      message: `${RECIPE_MESSAGES.recipe_not_found} Name a recipe; this server does not read a recipe from a path or URL.`,
      retryable: false,
      ...(recipe.writes ? { writeState: "not_applied" } : {}),
    });
  const answer = await run();
  const refused = door.refusalOf(answer);
  if (!refused) return answer;
  const fixed =
    RECIPE_MESSAGES[refused.code] ??
    (LOCAL_PATH.test(refused.message)
      ? "The recipe operation was refused. Its details are withheld because they named a local path."
      : undefined);
  return fixed === undefined
    ? answer
    : door.withRefusal(answer, { ...refused, message: fixed });
}
