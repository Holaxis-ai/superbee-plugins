# Build a public guide

This example uses the [documentation recipe](../../recipes/codebase-documentation) to choose
pages and the public Publisher package to render them. Use Node 22.14 or later. Run these
commands here in a trusted checkout.

```sh
npm ci --ignore-scripts
npm run review
```

Inspect the files in `preview/`, including Markdown and search data. Both the linked units
page and the start page are public. The system, publication and section records stay out
of the generated files. After reviewing, supply the printed fingerprint separately.

```sh
npm run build -- sha256:REPLACE_WITH_REVIEWED_DIGEST
```

Serve only `dist/` on a static host with directory indexes. Keep the builder and lockfile
pinned too. The digest detects changes in selected content. It cannot approve a destination
or authenticate build code. Each command requires a fresh output directory.

## Use your own records

Run against a fixed checkout with typed documents and a Documentation Publication.
The sample shows the four records needed for a single page (system, publication, section
and guide). Installing the recipe separately adds conventions for authors. It never runs
this example. The build captures a local v1 snapshot of the whole bundle, including
non-public records. Keep that snapshot private.

```sh
npm run review -- /path/to/bundle documentation-publications/current
npm run build -- sha256:REPLACE_WITH_REVIEWED_DIGEST /path/to/bundle documentation-publications/current
```

[select.mjs](select.mjs) resolves one system, ordered sections, a home in navigation and
optional supporting pages. Declare `Documentation Trigger` in `operational_types` and add
any other record types to exclude. Review every selected body, including links. This example
passes only page titles and Markdown to the renderer along with navigation and site identity.
It assumes Publisher-compatible Markdown and supplies no diagrams, credentials or deployment.
