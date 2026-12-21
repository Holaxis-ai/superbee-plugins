import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { compile } from "./compile.mjs";

const [approval, origin] = process.argv.slice(2);
const { files, headers, digest } = await compile(origin);
const output = approval === "--review" ? "preview" : "dist";
if (output === "dist" && approval !== digest) throw Error("Missing or changed review digest");
await mkdir(output);
for (const [path, contents] of files) {
  const file = join(output, "site", path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, contents, { flag: "wx" });
}
await writeFile(join(output, "headers.json"), JSON.stringify(headers, null, 2) + "\n", { flag: "wx" });
console.log(output, files.size, "files", digest);
