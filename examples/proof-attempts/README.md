# One claim, two arguments

Suppose an integer is divisible by 3 and by 4. Is it divisible by 12?
The first attempt multiplies divisors without checking whether they share
a factor. The input 4 with divisors 2 and 4 defeats that general rule.
It does **not** defeat the original claim. A second attempt uses the fact
that 3 and 4 are coprime.

This synthetic exercise uses Superbee CLI 0.4.10 with a local bundle. From the
root of a pinned checkout, set up a new disposable bundle in a shell.

```sh
B="$(mktemp -d)/study"
superbee init --dir "$B" --create-only --recipe none
superbee recipe add proof-research --cookbook --index ./recipe-index.json --dir "$B" --actor process:proof-example
```

The cookbook installs qualified Deep Research and then Proof Attempts.
If your bundle already has the matching Deep Research definitions, adding
the cookbook again preserves them. To install just the extension on that
base, use `superbee recipe add holaxis-proof-attempts --index ./recipe-index.json --dir "$B" --actor process:proof-example`.
The standalone command does not install prerequisites. An older bare
`Research Claim` is a different type. There is no implicit migration.

## Record the failed route and the repair

Keep the same shell. The following commands explicitly create sample records.
The cookbook itself adds definitions only.

```sh
core=github.com/holaxis-ai/superbee-plugins/deep-research
attempt='github.com/holaxis-ai/superbee-plugins/proof-attempts/Proof Attempt'
record_proof_example() { superbee new "$@" --dir "$B" --actor process:proof-example; }

record_proof_example "$core/Research Question" divisors --title 'Can we multiply these divisors?' \
  --progress_status investigating --next_action 'Check the assumptions of the product rule.'
record_proof_example "$core/Research Claim" twelve --title 'Divisibility by twelve' \
  --statement 'If 3 and 4 divide n then 12 divides n.' --scope 'All integers n' \
  --assertion_mode hypothesis --evidence_state unassessed --review_state unreviewed
record_proof_example "$core/Research Source" worksheet --title 'Divisibility worksheet' \
  --citation 'This example, worksheet-v1, lines A and B below' --inspection_state inspected
record_proof_example "$core/Research Observation" four --title 'Repeated factor' \
  --observation '2 and 4 divide 4, but 8 does not.' --locator 'Line A' \
  --inspection_mode source_text --link 'drawn from=research-sources/worksheet'
record_proof_example "$core/Research Observation" coprime --title 'Coprime factors' \
  --observation 'Writing n = 4k gives 3 dividing k since 4 is 1 modulo 3.' \
  --locator 'Line B' --inspection_mode source_text --link 'drawn from=research-sources/worksheet'

record_proof_attempt() {
  record_proof_example "$attempt" "$@" --target twelve --revision worksheet-v1 \
    --link 'addresses=research-questions/divisors' --link 'tests claim=research-claims/twelve'
}
record_proof_attempt unrestricted --title 'Multiply arbitrary divisors' --method 'Unrestricted product rule' \
  --outcome rejected --revisit_when 'Prove that the divisors are coprime.' \
  --link 'observed result=research-observations/four'
record_proof_attempt reduced --title 'Reduce modulo three' --method 'Use 4 = 1 modulo 3' \
  --outcome checked --replay 'Inspect line B of worksheet-v1.' \
  --link 'observed result=research-observations/coprime' \
  --link 'revises attempt=proof-attempts/unrestricted'
```

**Worksheet v1**

- **Line A.** Both 2 and 4 divide 4. Their product 8 does not.
- **Line B.** Write n = 4k. Since 3 divides n and 4 ≡ 1 modulo 3,
  k ≡ 0 modulo 3. Hence n = 12j for an integer j.

## Inspect the handoff

```sh
superbee link show research-claims/twelve --text 'tests claim' --dir "$B"
superbee link show proof-attempts/reduced --dir "$B"
superbee list --type "$attempt" --field outcome=rejected --fields target,method,revisit_when --dir "$B"
superbee doc read research-claims/twelve --dir "$B"
superbee status --dir "$B"
```

The claim has two incoming attempts. The revised attempt leads back to the
failure. Both observations trace to one source. The target still says
`unassessed` until a separate review. The worksheet contains a written
argument. No automated mathematical verification took place.

For real work, fill in the scaffolded sections with the exact hypotheses,
method, control and next test. See the [installed workflow](../../recipes/holaxis-proof-attempts/references/holaxis-proof-attempts/workflow.md).
The [consumer test](../../scripts/proof-attempts.test.mjs) also exercises
candidate premises, wrong target types and invalid outcomes.
