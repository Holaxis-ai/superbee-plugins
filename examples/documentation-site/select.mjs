// Pure selection for the codebase-documentation recipe. Both renderers use these IDs.
export const triggerKind = "Documentation Trigger";

export class SelectionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.details = details;
  }
}

function field(record, key) {
  const value = record.frontmatter[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new SelectionError(`${record.id} requires a nonempty ${key}`);
  }
  return value.trim();
}

function list(record, key) {
  const value = record.frontmatter[key];
  if (value === undefined) return [];
  const items = typeof value === "string" ? [value] : value;
  if (!Array.isArray(items) || items.some(item => typeof item !== "string" || !item.trim())) {
    throw new SelectionError(`${record.id} requires nonempty strings in ${key}`);
  }
  const ids = items.map(item => item.trim());
  if (new Set(ids).size !== ids.length) throw new SelectionError(`Duplicate in ${record.id} ${key}`);
  return ids;
}

export function selectDocumentation(documents, relationships, publicationId) {
  function record(id, kind) {
    const doc = documents.get(id);
    if (doc?.frontmatter?.type !== kind) {
      throw new SelectionError(`Expected ${kind} at ${id}`, { target: id });
    }
    return doc;
  }

  const publication = record(publicationId, "Documentation Publication");
  const links = relationships.filter(link => link?.from === publicationId);
  const systems = links.filter(link => link.text === "for system");
  if (systems.length !== 1) throw new SelectionError("Expected one 'for system' link");
  const system = record(systems[0].to, "Documentation System");
  const product = { name: field(system, "product_name") };
  if (system.frontmatter.version_label !== undefined) product.versionLabel = field(system, "version_label");
  if (system.frontmatter.repository_url !== undefined) product.repositoryUrl = field(system, "repository_url");

  const operationalTypes = list(publication, "operational_types");
  if (!operationalTypes.includes(triggerKind)) {
    throw new SelectionError(`Exclude ${triggerKind} in operational_types`, { requiredType: triggerKind });
  }
  const selected = new Set();
  function include(id) {
    const page = documents.get(id);
    if (!page) throw new SelectionError(`Missing page ${id}`);
    const type = page.frontmatter?.type;
    if (operationalTypes.includes(type)) throw new SelectionError(`Operational page ${id}`, { type });
    if (selected.has(id)) throw new SelectionError(`Page selected twice: ${id}`);
    selected.add(id);
  }

  const sections = new Map();
  const labels = new Set();
  for (const link of links) {
    if (link.text !== "contains") continue;
    const section = record(link.to, "Documentation Section");
    const raw = field(section, "order");
    const order = Number(raw);
    if (!/^(0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(order) || sections.has(order)) {
      throw new SelectionError(`Invalid or repeated section order ${raw}`);
    }
    const label = field(section, "title");
    if (labels.has(label)) throw new SelectionError(`Repeated section title ${label}`);
    labels.add(label);
    const ids = list(section, "documents");
    if (!ids.length) throw new SelectionError(`Empty section ${section.id}`);
    ids.forEach(include);
    sections.set(order, { label, documents: ids });
  }
  const navigation = [...sections].sort(([a], [b]) => a - b).map(([, section]) => section);
  const home = field(publication, "home");
  if (!selected.has(home)) throw new SelectionError(`Home page ${home} must appear in navigation`);
  const supportingDocuments = list(publication, "supporting_documents").sort();
  supportingDocuments.forEach(include);
  return { product, home, navigation, supportingDocuments, operationalTypes };
}
