import { parseArgs } from "node:util";

import { configure, clientUsage } from "./client-registration.js";

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (
    command === "install" ||
    command === "uninstall" ||
    command === "status"
  ) {
    await configure(command, args, openWorkspace);
    return;
  }
  const { values } = parseArgs({
    options: {
      dir: { type: "string" },
      workspace: { type: "string" },
      actor: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "superbee-mcp [--dir <directory> | --workspace <catalog ID or label>] [--actor <identity>]\n" +
        clientUsage,
    );
    return;
  }
  if (values.dir !== undefined && values.workspace !== undefined)
    throw new Error("Select exactly one workspace with --dir or --workspace.");
  const { source, operationTools } = await openWorkspace(
    values.dir,
    values.workspace,
    values.actor,
  );
  const { startMcpStdioServer } = await import("./server.js");
  await startMcpStdioServer(source, operationTools);
}

/**
 * Checks a fixed bundle once with the person alone, then answers a source the server opens for
 * each connection with that connection's agent as the producer.
 */
async function openWorkspace(dir?: string, workspace?: string, actor?: string) {
  const provider = await import("@superbee/cli/view-workspace/v1").catch(
    (error: NodeJS.ErrnoException) => {
      if (
        error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED" ||
        error.code === "ERR_MODULE_NOT_FOUND"
      ) {
        throw new Error(
          "Install the compatible @superbee/cli tarball with the view-workspace/v1 export alongside superbee-mcp.",
        );
      }
      throw error;
    },
  );
  if (
    typeof provider.createViewWorkspaceCatalog !== "function" ||
    typeof provider.createBundlelessViewHost !== "function" ||
    typeof provider.localOperationTools !== "function"
  )
    throw new Error(
      "Install the compatible @superbee/cli tarball with catalog, bundleless View and operation tool support.",
    );
  const operationTools = provider.localOperationTools();
  if (dir === undefined && workspace === undefined) {
    return {
      source: {
        catalog: true,
        open: async (producer: string) => ({
          catalog: provider.createViewWorkspaceCatalog({ actor, producer }),
          bundleless: provider.createBundlelessViewHost(),
        }),
      },
      operationTools,
    };
  }
  const open = (producer?: string) =>
    dir !== undefined
      ? provider.openViewWorkspace("directory", dir, { actor, producer })
      : provider.openViewWorkspace("catalog", workspace!, { actor, producer });
  await open();
  return { source: { catalog: false, open }, operationTools };
}
main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
