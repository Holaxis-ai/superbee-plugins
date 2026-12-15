---
type: Reference
title: How to inspect and retry a proof
---
# How to inspect and retry a proof

Start with a Research Question and a scoped Research Claim. Before doing more
work, follow incoming `tests claim` links to earlier attempts. Compare the
quantifiers, input revision and stopping condition. Short searches can stay in
the question. Give an approach its own record when a later researcher would
want to find it independently.

## Try the cheapest way to disprove the argument

Use `addresses` for the question and `tests claim` for the target. Link each
proposed premise with `tries using`. State the substitution, identify its weakest
assumption and try a small counterexample. For instance, inferring divisibility
by a product from divisibility by each factor fails for 2 and 4 on input 4.
That example leaves the specific question for 3 and 4 open. Their coprimality
suggests a repair.

Record a resource limit in advance for comparisons. Preserve the actual
method, relevant code and environment revisions, exact checker or proof
location, cost and result. Link `observed result` to a Research Observation
that points to the inspected Research Source via `drawn from`. Multiple checks
on one trace share provenance.

## Review the outcome in scope

| Outcome | Next action |
| --- | --- |
| planned | State the target and the first test before searching. |
| inconclusive | Record the missing premise or budget limit and a concrete retry trigger. |
| rejected | Preserve the smallest failing step. Check which proposition it actually contradicts. |
| checked | Describe exactly what passed and what a reviewer still needs to assess. |

For a replacement proof, compare the exact statement and assumptions, replay
in a clean environment, inspect axioms and exclude indirect use of the original.
A proof of a helper lemma leaves the parent claim open. For a written argument,
name the lines examined and unresolved steps. Record publication priority and
external scrutiny separately.

Only after assessing the evidence should a reviewer change `supported by`,
`challenged by` or `depends on claim` on the relevant claim, or `answered by`
on the question. Failed search, timeout and similarity scores cannot establish
those conclusions. The schema checks declared values, headings and link types.
It cannot require a link to be present, run a proof, authenticate review or
decide mathematical truth.

## Resume after a change

When a premise changes, inspect incoming `tries using` links for attempts worth
retrying and incoming `depends on claim` links for conclusions needing review.
Look for independent support. Create a revised attempt with `revises attempt`
pointing back to its predecessor. State what changed and retain the original
outcome. Keep search rankings in reproducible analysis output.

For a discovery experiment, compare time and cost to independently checked
solutions under an equal budget. Include losses and repeated failed approaches.
Keep the hidden solution, aliases, downstream uses and revealing summaries out
of the search index. Proof-term similarity needs a known input proof. Never use
the hidden solution as that input.
