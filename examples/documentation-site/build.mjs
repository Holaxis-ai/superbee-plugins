import { realpath } from "node:fs/promises";
import { capturePublicationSnapshot, PUBLICATION_SNAPSHOT_V1 } from "superbee/publication";
import { previewSite, writeSite } from "@superbee/publisher/node";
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
    capabilities: ["search"], pageNavigation: true,
    pages: [
      ...navigation.flatMap(section => section.documents.map(id => ({ ...page(id), group: section.label }))),
      ...supportingDocuments.map(id => ({ ...page(id), listed: false })),
    ],
  };

  const { directory, fileCount, digest } = approval === "--review"
    ? await previewSite(site, "preview")
    : await writeSite(site, "dist", approval);
  console.log(directory, fileCount, "files", digest);
} finally {
  await snapshot.close();
}
