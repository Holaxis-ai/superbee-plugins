import { createViewBridgeHost, viewFrameHeaders } from "@superbee/view-host";
import { documentsRead, runOperation } from "@superbee/operations";

async function launch({ entry, integrity, row }) {
  // The deployment must guarantee a single immutable representation per entry URL.
  const response = await fetch(entry, {
    redirect: "error", integrity, mode: "same-origin", credentials: "omit", signal: AbortSignal.timeout(10000),
  });
  if (response.status !== 200) throw Error("Entry unavailable");
  for (const [name, value] of Object.entries(viewFrameHeaders(location.origin))) {
    if (response.headers.get(name) !== value) throw Error("Missing entry protections");
  }
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts";
  frame.title = "Basket calculator";
  const bundle = { id: row.version, name: "Hawthorn Orchard" };
  const store = {
    async read(id) {
      if (id === row.doc.id) return row;
      throw Object.assign(Error("Unknown page"), { code: "ENOENT" });
    },
  };
  const execute = (operation, { bundleId, ...input }, signal) => {
    if (operation !== documentsRead.id || bundleId !== bundle.id) throw Error("Unavailable");
    return runOperation(documentsRead, input, { store }, {
      signal, deadline: new Date(Date.now() + 10000),
    });
  };
  frame.src = entry;
  document.querySelector("main").replaceChildren(frame);
  const source = frame.contentWindow;
  const bridge = createViewBridgeHost(source, bundle, execute, {
    operations: [documentsRead.id],
    mode: "snapshot",
    admitted: () => frame.isConnected && frame.contentWindow === source,
    invalidate: () => frame.remove(),
  });
  const listener = event => void bridge.receive(event);
  addEventListener("message", listener);
  addEventListener("pagehide", event => {
    if (!event.persisted) {
      removeEventListener("message", listener);
      bridge.stop();
      frame.remove();
    }
  });
}
launch(CONFIG).catch(() => {
  document.querySelector("main").textContent = "Unable to open this View.";
});
