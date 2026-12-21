import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { compile, local } from "./compile.mjs";

const checking = process.argv[2] === "--verify";
const [approval, origin = local] = process.argv.slice(checking ? 3 : 2);
const { files, headers, digest } = await compile(origin);
const output = !checking && approval === "--review" ? "preview" : "dist";
if (output === "dist" && approval !== digest) throw Error("Missing or changed review digest");
if (checking) {
  const { verify } = await import("./verify.mjs");
  await verify(origin, files, headers);
  console.log("Verified", files.size, "files and the View headers at", origin);
} else {
  await mkdir(output);
  for (const [path, contents] of files) {
    const file = join(output, "site", path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents, { flag: "wx" });
  }
  await writeFile(join(output, "headers.json"), JSON.stringify(headers, null, 2) + "\n", { flag: "wx" });
  console.log(output, files.size, "files", digest);
}
