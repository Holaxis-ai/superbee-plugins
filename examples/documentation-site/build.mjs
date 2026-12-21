import { mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { capturePublicationSnapshot, PUBLICATION_SNAPSHOT_V1 } from "superbee/publication";
import { build, fingerprint } from "@superbee/publisher";
import { selectDocumentation } from "./select.mjs";

const [approval, folder = "bundle", publication = "documentation-publications/current"] = process.argv.slice(2);
if (!approval) throw new Error("Supply the fingerprint from npm run review");
const snapshot = await capturePublicationSnapshot({
  schema: PUBLICATION_SNAPSHOT_V1,
  source: { kind: "filesystem", root: await realpath(folder) },
});
try {
  const { documents, relationships, source } = snapshot.manifest;
  const records = new Map(documents.map(doc => [doc.id, doc]));
  const { product, home, navigation, supportingDocuments } = selectDocumentation(records, relationships, publication);
  function page(id) {
    const { frontmatter, body } = records.get(id);
    return { id, title: frontmatter.title, body };
  }
  const site = {
    audience: "public", edition: source.okfEdition, title: product.name, home,
    pages: [
      ...navigation.flatMap(section => section.documents.map(id => ({ ...page(id), group: section.label }))),
      ...supportingDocuments.map(id => ({ ...page(id), listed: false })),
    ],
  };

  const review = approval === "--review";
  const digest = review ? fingerprint(site) : approval;
  const files = build(site, digest);
  const output = review ? "preview" : "dist";
  // Refuse a previous build. A withdrawn page must never survive a rebuild.
  await mkdir(output);
  for (const [path, contents] of files) {
    const file = join(output, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents, { flag: "wx" });
  }
  console.log(output, files.size, "files", digest);
} finally {
  await snapshot.close();
}
