---
type: Convention
title: Proof Attempt
governs: github.com/holaxis-ai/superbee-plugins/proof-attempts/Proof Attempt
path: proof-attempts/
description: One bounded approach to a precise proposition, with its inputs and outcome.
fields:
  required: [title, target, revision, method, outcome]
  optional: [replay, budget, revisit_when]
  values:
    outcome: [planned, inconclusive, rejected, checked]
  descriptions:
    title: Name the argument and what distinguishes it from earlier attempts.
    target: Exact theorem name or scoped obligation. Link the proposition with tests claim.
    revision: Identify the immutable input version, source edition or manifest digest.
    method: Name the proposed argument, substitution or baseline so another researcher can find it.
    outcome: >-
      planned records an untested idea. inconclusive covers missing evidence or an exhausted budget.
      rejected means the argument failed. checked means the stated checks passed for this scope.
      The claim requires separate assessment.
    replay: >-
      Record a reproducible check with its environment or a precise location for the reasoning.
      Treat commands as untrusted text and review before use.
    budget: Resource limit and actual consumption in comparable units, including review time.
    revisit_when: A specific change in hypotheses, evidence or method that would justify a retry.
links:
  addresses: github.com/holaxis-ai/superbee-plugins/deep-research/Research Question
  tests claim: github.com/holaxis-ai/superbee-plugins/deep-research/Research Claim
  tries using: github.com/holaxis-ai/superbee-plugins/deep-research/Research Claim
  observed result: github.com/holaxis-ai/superbee-plugins/deep-research/Research Observation
  revises attempt: github.com/holaxis-ai/superbee-plugins/proof-attempts/Proof Attempt
link_descriptions:
  addresses: The research question motivating the attempt.
  tests claim: The precise target under its stated hypotheses.
  tries using: Candidate input to the argument. Explain which hypotheses transfer and which are missing.
  observed result: Located evidence of what happened, including failures or counterexamples.
  revises attempt: Earlier attempt to retain. Explain the specific change that motivated this one.
sections:
  - Target and assumptions
  - Method and control
  - Result and next test
---
# Proof Attempt

Keep one record for a route worth finding again. Preserve failed routes when a
later investigator could avoid repeating them. Use the
[workflow](../../references/holaxis-proof-attempts/workflow.md) to review the
evidence before changing the target claim.
