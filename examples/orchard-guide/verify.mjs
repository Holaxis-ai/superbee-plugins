import { createOriginProbe, verifySite } from "@superbee/publisher/verify";

// The portable check covers every byte. This site also needs two protected routes.
export async function verify(origin, files, headers) {
  const { results, ok } = await verifySite(origin, files);
  if (!ok) throw Error("Unexpected deployment at " + results.filter(r => r.outcome !== "match").map(r => r.route).join(", "));
  const probe = createOriginProbe(origin);
  for (const [route, required] of Object.entries(headers)) {
    const { expected } = results.find(r => r.route === route);
    const response = await probe.get(route, expected.size);
    if (response.status !== 200 || response.digest !== expected.digest) throw Error("Changed response at " + route);
    for (const [name, value] of Object.entries(required)) {
      if (response.headers[name.toLowerCase()] !== value) throw Error("Expected " + name + " at " + route);
    }
  }
}
