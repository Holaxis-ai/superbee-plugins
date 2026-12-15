---
type: Recipe
id: holaxis-proof-attempts
title: Proof Attempts
version: 0.1.0-pre.1
summary: Record which argument was tried against an exact claim and what would justify another attempt.
offer: Track proof attempts, see why an argument failed and revisit it when a missing assumption changes.
content_policy: definitions-only
references:
  - references/holaxis-proof-attempts/workflow.md
---
# Proof Attempts

This experimental extension adds one Kind to qualified Deep Research.
Use the `proof-research` cookbook for both recipes in order. When installing
by path, install `holaxis-deep-research` first. The extension binds to its
qualified Research Question, Research Claim and Research Observation selectors.

Installation adds a convention and a reference. It creates no research records,
runs no checker, reads no credentials and grants no access. Existing records
keep their original types. No automatic migration or evidence assessment occurs.
