import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
const readJson = async file => JSON.parse(await readFile(new URL(file,import.meta.url),'utf8'));
// The plugin compatibility value the CLI checks, and the Core package version installed as a peer.
const PLUGIN_CORE='0.2.0-pre.60';
const CORE_PACKAGE='0.4.10-pre.12';
test('private integration metadata retains optional compatibility and lockfile contains only installable tools',async () => {
  const root = await readJson('../package.json');
  const pkg = await readJson('../integrations/github/package.json');
  const lock = await readJson('../package-lock.json');
  assert.deepEqual(root.workspaces,['integrations/*']);
  assert.equal(pkg.name,'@superbee/integration-github');
  assert.equal(pkg.version,'0.1.0-pre.1');
  assert.equal(pkg.private,true);
  assert.equal(pkg.publishConfig,undefined);
  assert.deepEqual(pkg.repository,{type:'git',url:'git+https://github.com/Holaxis-ai/superbee-plugins.git',directory:'integrations/github'});
  assert.deepEqual(pkg.peerDependencies,{'@superbee/core':CORE_PACKAGE});
  assert.deepEqual(pkg.peerDependenciesMeta,{'@superbee/core':{optional:true}});
  // The plugin compatibility value is not the Core package version.
  assert.equal(pkg.superbeeIntegration.core,PLUGIN_CORE);
  assert.deepEqual(pkg.superbeeIntegration.profiles,[{id:'github-issues',version:2,entry:'dist/profile.mjs'}]);
  assert.equal(pkg.dependencies,undefined);
  assert.equal(pkg.devDependencies,undefined);
  assert.equal(root.dependencies,undefined);
  assert.equal(root.devDependencies['@superbee/core'],undefined);
  assert.equal(lock.packages['node_modules/@superbee/core'],undefined,'npm ci must not require unpublished Core');
  for (const [name,row] of Object.entries(lock.packages)) {
    if (row.link) assert.ok(['integrations/github','integrations/blender','integrations/verification','integrations/civic-records'].includes(row.resolved));
    else if (name.startsWith('node_modules/')) assert.match(row.resolved,/^https:\/\/registry\.npmjs\.org\//,'no local candidate paths in committed dependency sources');
    else assert.ok(['', 'integrations/github', 'integrations/blender', 'integrations/verification', 'integrations/civic-records'].includes(name),'only the intended plugin workspace belongs in the lockfile');
  }
  assert.deepEqual(lock.packages['integrations/github'].peerDependencies,pkg.peerDependencies);
  assert.deepEqual(lock.packages['integrations/github'].peerDependenciesMeta,pkg.peerDependenciesMeta);
  assert.match(pkg.scripts.prepublishOnly,/Integration npm publication is disabled/);
  assert.match(pkg.scripts.prepublishOnly,/process\.exit\(1\)/);
  assert.equal(root.devDependencies.tsx,'4.23.15');
});

test('Blender local operation retains exact Core compatibility',async () => {
  const blender = await readJson('../integrations/blender/package.json');
  assert.equal(blender.superbeeLocalOperations.core,PLUGIN_CORE);
});

test('verification local operation retains exact Core compatibility',async () => {
  const verification = await readJson('../integrations/verification/package.json');
  assert.equal(verification.superbeeLocalOperations.core,PLUGIN_CORE);
});

test('civic-records local operation retains private publication and exact Core compatibility',async()=>{
  const civic=await readJson('../integrations/civic-records/package.json');
  assert.equal(civic.private,true);
  assert.equal(civic.superbeeLocalOperations.core,PLUGIN_CORE);
  assert.deepEqual(civic.peerDependencies,{'@superbee/core':CORE_PACKAGE});
  assert.deepEqual(civic.superbeeLocalOperations.assets,[]);
  assert.match(civic.scripts.prepublishOnly,/process\.exit\(1\)/);
  assert.equal(civic.dependencies,undefined);
});
