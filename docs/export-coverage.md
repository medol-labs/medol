# Export coverage for project deliverables

The input to a project generator is the versioned CodegenModel export, not
the editor's EmModel, a SQLite database or a second DSL parser. The following
fields are additive to schema v1. Older exports may omit them. Re-export the
project before treating an absent field as evidence that nothing was modeled.

| Editor fact | Standard export | Consumer boundary |
| --- | --- | --- |
| Domains, deployments, frontend includes | domains, deployments, frontendApplications | Deployment intent, not observed topology |
| Notes, decisions, risks and metrics | contexts[] with the same collections | Authored facts, not measured results |
| Context-level integrations, automations and read models | contexts[].standaloneElements | Integration source and target are system names; no invented slice or command |
| Actor, command, event, view, automation, screen | slices[].actors, commands, events, readmodels, processors, screens | Possible outcomes, not a guaranteed execution order |
| Lifecycle | slices[].startsLifecycle, stateChange and transitions | Guards are a separate compatibility contract; see modeling-semantics.md |
| Element links | relationships[] with source, target and label | Join by exported element ID, including spec IDs. Do not infer updates from all inbound dependencies |
| Explicit user journeys | userJourneys[].stages and transitions | Stage contextId references a context. Both transition endpoints reference stage IDs. Conditions are text, not executable predicates |
| Given/when/then examples and rules | slices[].specifications | Event, REJECT and ERROR are distinct. Exceptions need reviewed executor assertions |
| Field types and mapping | typeRef, cardinality, optional, flags and source | Normalized fields, not a round-trip representation of the DSL |

The editor uses internal paths and source positions. A consumer should use
exported IDs and the model fingerprint, never reconstruct IDs from titles.
The relationship list describes resolved labeled links between exported
elements. Runtime dependencies may collapse duplicate endpoint pairs or
include inferred edges. A journey is not an approved Simulation case.

Not part of the model: authored document edits, SQLite revisions, acceptance
approvals, fixtures, credentials, deployment observations and test results.
Maintain those separately. The generator's documentation mode renders nine
standard document kinds from this contract. It does not reproduce legacy
layout, SQLite section IDs, AI reviews or GB/T-specific delivery profiles.
