import assert from 'node:assert/strict';
import {cp, mkdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createWorkspace, isolatedEnvironment, runProcess} from './vendor/package-verification/src/harness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const core = 'github.com/holaxis-ai/superbee-plugins/deep-research/Research ';
const attempt = 'github.com/holaxis-ai/superbee-plugins/proof-attempts/Proof Attempt';
const base = 'holaxis-deep-research';
const extension = 'holaxis-proof-attempts';

test('Proof Research on the published CLI preserves a failed argument and a repair', {timeout: 300_000}, async t => {
  const workspace = await createWorkspace();
  t.after(() => workspace.close());
  const cwd = workspace.root;
  const home = join(cwd, 'home');
  await mkdir(home);
  const env = isolatedEnvironment({home, values: {PATH: process.env.PATH, SUPERBEE_ACTOR: 'process:proof-example'}});
  const run = (args, expected = 0) => runProcess(process.execPath, args, {cwd, env, expected, timeout: 120_000});
  assert.ok(process.env.npm_execpath, 'Run through npm exec -- node --test scripts/proof-attempts.test.mjs');
  const tool = join(cwd, 'tool');
  await run([process.env.npm_execpath, 'install', '--prefix', tool,
    process.env.SUPERBEE_CLI_TARBALL ?? 'superbee@0.4.10',
    '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', '--registry=https://registry.npmjs.org/']);
  const cli = join(tool, 'node_modules/superbee/dist/superbee.mjs');
  const sb = async (...args) => JSON.parse((await run([cli, ...args, '--json'])).stdout);
  const {identity} = await sb('version');
  assert.equal(identity.package.version, '0.4.10');
  assert.equal(identity.source.commit, '2e24badd74af1aa7976d41cb87b7b120de235bf2');
  assert.equal(identity.artifact.channel, 'npm-package');
  assert.equal(identity.source.dirty, false);

  const index = join(cwd, 'recipe-index.json');
  await cp(join(root, 'recipe-index.json'), index);
  for (const id of [base, extension]) {
    await cp(join(root, 'recipes', id), join(cwd, 'recipes', id), {recursive: true});
  }
  const validated = await sb('recipe', 'validate', join(cwd, 'recipes', extension));
  assert.equal(validated.ok, true);
  assert.deepEqual(validated.connectors, []);
  const fresh = join(cwd, 'fresh');
  await sb('init', '--recipe', 'none', '--create-only', '--dir', fresh);
  const first = await sb('recipe', 'add', 'proof-research', '--cookbook', '--index', index, '--dir', fresh);
  assert.deepEqual(first.recipes.map(r => [r.id, r.changed]), [[base, true], [extension, true]]);
  const bundle = join(cwd, 'study');
  const call = (...args) => sb(...args, '--dir', bundle);
  const install = id => call('recipe', 'add', id, '--cookbook', '--index', index);
  const health = async () => {
    const status = await call('status');
    for (const k of ['malformed', 'kind_warnings', 'unresolved_links', 'orphans', 'link_type_violations', 'conformance_debt']) {
      assert.equal(status[k], 0, k);
    }
    return status;
  };
  await call('init', '--recipe', 'none', '--create-only');
  await install('research');
  const before = (await call('kinds')).kinds;
  assert.equal(before.length, 4);
  const claimPath = join(bundle, 'conventions', base, 'research-claim.md');
  const original = await readFile(claimPath);
  const added = await install('proof-research');
  assert.deepEqual(added.recipes.map(r => [r.id, r.changed]), [[base, false], [extension, true]]);
  assert.equal((await install('proof-research')).changed, false);
  assert.deepEqual(await readFile(claimPath), original);
  const kinds = (await call('kinds')).kinds;
  assert.deepEqual(kinds, (await sb('kinds', '--dir', fresh)).kinds);
  assert.deepEqual(kinds.filter(k => k.governs !== attempt), before);
  assert.deepEqual(kinds.find(k => k.governs === attempt).links, {
    addresses: core + 'Question', 'tests claim': core + 'Claim', 'tries using': core + 'Claim',
    'observed result': core + 'Observation', 'revises attempt': attempt,
  });
  assert.equal((await health()).docs, 9, 'only the five conventions and four references');
  assert.equal((await call('list', '--type', attempt)).count, 0);

  const record = (type, id, title, ...args) => call('new', type, id, '--title', title, ...args);
  const claim = (id, statement) => record(core + 'Claim', id, statement, '--statement', statement,
    '--scope', 'Integers', '--assertion_mode', 'hypothesis', '--evidence_state', 'unassessed', '--review_state', 'unreviewed');
  await claim('twelve', 'If 3 and 4 divide n then 12 divides n.');
  await claim('product', 'The product of two divisors always divides n.');
  await record(core + 'Question', 'divisors', 'Can we multiply these divisors?',
    '--progress_status', 'investigating', '--next_action', 'Inspect the hypotheses.');
  await record(core + 'Source', 'worksheet', 'Worksheet', '--citation', 'Synthetic worksheet-v1', '--inspection_state', 'inspected');
  for (const [id, line, observation] of [
    ['four', 'A', '2 and 4 divide 4. Their product does not.'],
    ['coprime', 'B', 'Writing n = 4k gives 3 dividing k since 4 is 1 modulo 3.'],
  ]) {
    await record(core + 'Observation', id, observation, '--observation', observation,
      '--locator', line, '--inspection_mode', 'source_text', '--link', 'drawn from=research-sources/worksheet');
  }
  const fields = ['--target', 'twelve', '--revision', 'worksheet-v1', '--method', 'Divisor product'];
  const goal = ['--link', 'addresses=research-questions/divisors', '--link', 'tests claim=research-claims/twelve'];
  await record(attempt, 'unrestricted', 'Multiply arbitrary divisors', ...fields, ...goal,
    '--outcome', 'rejected', '--revisit_when', 'Prove the divisors are coprime.',
    '--link', 'tries using=research-claims/product', '--link', 'observed result=research-observations/four');
  await record(attempt, 'reduced', 'Reduce modulo three', ...goal, '--method', 'Use 4 = 1 modulo 3',
    '--revision', 'worksheet-v1', '--target', 'twelve', '--outcome', 'checked', '--replay', 'Inspect line B.',
    '--link', 'revises attempt=proof-attempts/unrestricted', '--link', 'observed result=research-observations/coprime');

  const links = (id, text) => call('link', 'show', id, '--text', text);
  assert.equal((await links('research-claims/twelve', 'tests claim')).backlink_count, 2);
  assert.equal((await links('research-claims/product', 'tries using')).backlink_count, 1);
  assert.equal((await links('proof-attempts/reduced', 'revises attempt')).outbound[0].to, 'proof-attempts/unrestricted');
  assert.equal((await links('research-sources/worksheet', 'drawn from')).backlink_count, 2);
  assert.equal((await call('doc', 'read', 'research-claims/twelve')).evidence_state, 'unassessed');
  const failed = await call('list', '--type', attempt, '--field', 'outcome=rejected', '--fields', 'revisit_when');
  assert.equal(failed.docs[0].revisit_when, 'Prove the divisors are coprime.');
  assert.equal((await health()).docs, 17);
  const error = await run([cli, 'new', attempt, 'bad', '--title', 'Invalid', ...fields,
    '--outcome', 'proven', '--dir', bundle, '--json'], 2);
  assert.match(error.stdout + error.stderr, /outcome|proven/);
  assert.equal((await call('list', '--type', attempt)).count, 2);

  // Typed link errors are reported by status in this CLI, even when the write succeeds.
  await record(attempt, 'wrong', 'Wrong target', ...fields, '--outcome', 'rejected',
    '--link', 'tests claim=research-observations/four');
  const lint = await call('status');
  assert.equal(lint.link_type_violations, 1);
  assert.equal(lint.link_type_violations_rows.rows[0].expected, attempt + ' -> ' + core + 'Claim');
});
