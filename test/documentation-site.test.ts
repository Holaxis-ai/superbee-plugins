import assert from "node:assert/strict";
import test from "node:test";
import { selectDocumentation } from "../examples/documentation-site/select.mjs";

function fixture() {
  const publication = {
    type: "Documentation Publication", home: "begin",
    operational_types: "Documentation Trigger", supporting_documents: ["units", "terms"],
  };
  const start = { type: "Documentation Section", order: "2", documents: "begin", title: "Start" };
  const more = { type: "Documentation Section", order: "10", documents: ["tips"], title: "More" };
  const records = {
    publication, start, more, system: { type: "Documentation System", product_name: "Station" },
    begin: {}, tips: {}, terms: {}, units: {}, review: { type: "Documentation Trigger" },
  };
  const links = [
    { from: "publication", text: "contains", to: "more" },
    { from: "other", text: "contains", to: "absent" },
    { from: "publication", text: "contains", to: "start" },
    { from: "publication", text: "for system", to: "system" },
  ];
  const documents = new Map(Object.entries(records).map(([id, frontmatter]) => [id, { id, frontmatter }]));
  return { publication, start, more, links, select: () => selectDocumentation(documents, links, "publication") };
}

test("documentation follows only the selected publication, with numerical order and public supporting pages", () => {
  assert.deepEqual(fixture().select(), {
    product: { name: "Station" }, home: "begin",
    navigation: [{ label: "Start", documents: ["begin"] }, { label: "More", documents: ["tips"] }],
    supportingDocuments: ["terms", "units"], operationalTypes: ["Documentation Trigger"],
  });
});

test("ambiguous or operational selections fail before rendering", () => {
  const cases: [(source: ReturnType<typeof fixture>) => void, RegExp][] = [
    [s => { s.links.pop(); }, /for system/],
    [s => { s.more.order = "2"; }, /section order/],
    [s => { s.start.documents = "unknown"; }, /Missing page/],
    [s => { s.more.documents = ["begin"]; }, /selected twice/],
    [s => { s.publication.home = "terms"; }, /navigation/],
    [s => { s.publication.supporting_documents = ["begin"]; }, /selected twice/],
    [s => { s.publication.operational_types = "Other"; }, /Exclude Documentation Trigger/],
    [s => { s.publication.supporting_documents = ["review"]; }, /Operational page/],
    [s => { s.start.documents = "review"; }, /Operational page/],
  ];
  for (const [change, expected] of cases) {
    const source = fixture();
    change(source);
    assert.throws(source.select, expected);
  }
});
