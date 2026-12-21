# A public guide with one interactive View

Search for **prices** at this fictional orchard, open **Basket prices**, then choose
**Estimate your basket total**. Change two baskets to three. The calculator reads the
same price page an agent can read through WebMCP. It never receives the rest of the guide.

To make your own edition, copy this directory. The [layout](layout.mjs) controls the
illustration, typography and placement of section and backlink lists. [The build](compile.mjs)
selects the public documents, opts into search and WebMCP and grants the calculator its
one page. Keep the [browser host](host.mjs) separate from your [View](bundle/views/basket.html).

## Try it locally

Use Node 22.14 or newer in a trusted checkout of this directory with its lockfile.

```sh
npm ci --ignore-scripts
npm run review
npm start
```

Open [the preview](http://127.0.0.1:4173/). Stop the server with Ctrl+C. Inspect
`preview/site/` including Markdown, search data, scripts and the View, and check
`preview/headers.json`. After review, supply the printed digest separately.

```sh
npm run build -- sha256:REPLACE_WITH_REVIEWED_DIGEST
```

Each command that writes files needs a fresh output directory. The digest binds the
selected inputs, output bytes and response policies. It cannot authenticate the build
code or approve a deployment. Run `npm test` to exercise the publication and its
refusals in Chromium. If needed, install that browser with `npx playwright install chromium`.

## Change a price or a View

Edit the single line `Pears cost $6.50 per basket.` in [prices.md](bundle/prices.md).
Use one to three digits before the decimal point and exactly two after it.
For example, try `$8.25`. Leave the rest of the sentence unchanged.

Move the previous `preview/` and `dist/` aside. Run `npm run review` again and
check the calculator in the preview. At $8.25, three baskets should total $24.75.
Run `npm test` to check the totals against the public price page. The deployment
check verifies files and headers. It cannot tell whether the calculator understood
an edited price.

[compile.mjs](compile.mjs) captures the entire local bundle once per build. Keep it
private. Only the titles and Markdown of `visit` and `prices` are selected for readers.
The build checks the [registration](bundle/views-registry/basket.md), access,
entry path and executable digest. Independently review both the registration and
[entry](bundle/views/basket.html) before updating their pins in the build script.

[host.mjs](host.mjs) offers one document read against Publisher's projection of
`prices`. The sandboxed View has no query, graph, write or navigation grant. Every
byte shipped to the browser is public. Keep secrets out of selected text and View code.

## Serve at another origin

For a dedicated HTTPS origin, pass the same canonical origin to both commands.

```sh
npm run review -- https://orchard.example
npm run build -- sha256:REPLACE_WITH_REVIEWED_DIGEST https://orchard.example
```

Review these files on disk. The preview server only accepts a loopback build.
Serve only `dist/site/` at the origin root with directory indexes. Configure the
host to send the exact response headers in `dist/headers.json` for the calculator
and entry, including direct visits. Keep the content-addressed entry directory exclusive
to its `index.html`. Apply the same restrictions to any aliases the host serves. The
sidecar itself has no effect on a static host.

Require a single immutable response per entry URL. The host script checks the entry
bytes and headers before opening the frame, which makes a separate request. Disable
redirects, rewrites, aliases with weaker headers, uploads and request-dependent
content. If the host cannot enforce those conditions, omit the View.

After deployment run the check with the same reviewed digest and origin.
For the running local preview, omit the origin.

```sh
npm run verify -- sha256:REPLACE_WITH_REVIEWED_DIGEST https://orchard.example
```

The check rebuilds locally, refuses a changed digest, compares every deployed
file and checks the View headers on both routes. It cannot detect extra routes
or prove the host will always return the same response. Also open the calculator
in a browser and try a direct visit to the View entry.
