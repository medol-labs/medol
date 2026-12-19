# MEDOL

## Local project mode

In a project initialized by the generator, use the checked-in launcher from
the project root. Docker and a POSIX shell are enough; Node is in the images.
Build the two local development tags in this repository first:

```sh
docker build --target exporter -f Dockerfile.project -t medol-export:p1.2 .
docker build -f Dockerfile.project -t medol-project:p3.3 .
```

```sh
./medol studio           # http://127.0.0.1:5172 (override MEDOL_PORT)
./medol studio --diff    # load semantic impact from the generator on launch
./medol validate         # read-only
./medol i18n zh-CN       # refresh export and list missing texts on stdout
./medol export           # update export and synchronize existing translations
```

In project mode, open **Project status** next to the disk comparison button.
Overview shows the saved source digest, export freshness, pinned generator,
pending decisions and per-target input hashes. Matching inputs do not prove
generated files are unchanged or that a build passed. Run `./medol check`
for generation verification. Diagnostics reflect the editor buffer.

For Model impact, export first, then start `./medol studio --diff` with the
current launcher and compatible pinned generator and editor. It compares the
Git HEAD export with the current export and mounts the report read-only for
this session. Re-export and restart after edits. Normal studio startup does
not require Git or the generator. SQLite workspaces have no project panel.

Commit `.medol/model-translations.json` with the export. Translations match
exact source texts. Removed texts move to `obsolete` and are restored when
they return. After a model change sync before editing translations. Authored
`.medol/translations.json` is separate and is not rewritten by this command.
The project image uses Node SQLite for temporary auxiliary tables only.

Project mode owns modeling, validation, translations and the standard export.
Generate project deliverables from that export with the code generator's
optional `docs` and `simulation` targets. They are disabled in new workspaces
until selected. Review and version documents, authored workflows and accepted
cases in the business repository. Document generation and journey review belong to the generated project.
Legacy workspace archives retain historical records; exporting a model does not approve or migrate them.

See [Export coverage and migration boundaries](docs/export-coverage.md) for
the mapping from editor semantics to project deliverables.

Use an existing Git checkout containing `.medol/source.medol`. From this repository:

```sh
npm run project -- open /path/to/project
npm run project -- export /path/to/project
```

Alternatively build the development editor and mount only the project's model directory:

```sh
docker build -f Dockerfile.project -t medol-project .
docker run --rm -p 127.0.0.1:5172:5172 -v /path/to/project/.medol:/workspace/.medol medol-project
docker run --rm -v /path/to/project/.medol:/workspace/.medol medol-project export
```

For headless generation without the native SQLite dependency, build only the export stage:

```sh
docker build --target exporter -f Dockerfile.project -t medol-export .
docker run --rm -v /path/to/project:/workspace medol-export
```

Use one editor server per project. The editor checks the loaded SHA-256 before replacing the file.
The preview window never autosaves. On a conflict, use Compare with disk, copy any
unsaved changes you want to keep, then reload and merge them against the disk version.
Git owns model history; auxiliary SQLite data is in memory and disappears on shutdown.
The normal SQLite studio is still available via `npm run dev`.

To import **one current draft** from a healthy SQLite backup, run
`npm run project -- migrate /path/to/project /path/to/medol.sqlite WORKSPACE_ID`.
The database is opened read-only and an existing source file is never replaced.
Keep the original database for versions, translations and documents.
Export writes `.medol/codegen-model.json` with SHA-256 hashes for the entry,
transitive imports and built-in models. Keep local imports within the project.
When imports live outside .medol, mount the entire trusted project at /workspace
instead of just its model directory. Use trusted local projects only.

Version baselines, document revisions, generation provenance, and delivery tags
follow [Version And Release Traceability](docs/versioning.md).

## Workspace Transfer

The workspace header provides **Export workspace** and **Import workspace** icon actions.
Export downloads a versioned `.medol-workspace.json` package containing the current editor
model source, saved model versions/releases, saved documents, generated Markdown baselines,
document revisions/source associations, workspace translations, and saved journey drafts, approvals, and parameter sets. Chat history, temporary agent execution state, local preferences, and credentials
are not included. Referenced external files are not embedded; make them available separately.

Import always creates and selects a new workspace; it never replaces an existing one.
Workspace, version, document, and revision IDs are remapped while preserving their associations.
Imported historical documents remain available through workspace archive export only.
Packages are limited to 64 MiB and validated before insertion; insertion errors roll back both
stores. Keep normal database backups as well: attached SQLite databases in WAL mode do not
guarantee cross-file atomicity during a machine/power failure. Packages can contain sensitive
model/document content; review them before sharing or committing them to Git.

This is a transfer/backup mechanism, not concurrent editing or automatic Git synchronization.
Run `npm run test:workspace-archive` to verify round-trip and rollback behavior.

MEDOL is a Domain Design Language for describing business domains, bounded contexts, concepts, event-modeling timelines, read models, rules, UI interactions, and code-generation intent.

The project provides a Langium language implementation, Monaco editor, React Flow visual model, agentic modeling workflow, and adapters for application code generation. Each `slice` is rendered as a timeline column in the order it appears in MEDOL.

## Project Vision

MEDOL treats domain design as a versionable, executable specification rather than a collection of disconnected diagrams and documents. The same model can drive collaborative Event Modeling, acceptance specifications, product and software documentation, UI layout previews, and application code generation.

The project combines two development ideas:

- **Agentic development**: a modeling agent understands MEDOL syntax, the current domain model, the selected modeling element, and project-specific knowledge. It can discuss requirements, identify missing decisions, and propose focused MEDOL patches. Changes remain reviewable in the editor before they are applied.
- **Spec-driven development**: MEDOL is the source of truth for business behavior and implementation intent. Commands, events, business rejections, read models, business concepts, UI interactions, examples, and Given-When-Then specifications are captured before downstream documents or code are generated.

The intended delivery loop is:

```text
domain conversation and uploaded knowledge
  -> agent-assisted MEDOL modeling
  -> semantic validation and visual review
  -> executable specifications and design documents
  -> frontend and backend generation
  -> implementation feedback returned to the model
```

AI is used as a collaborator around the specification, not as an opaque replacement for it. Deterministic parsing, semantic models, validation, previews, and generators keep generated results traceable to reviewed MEDOL source.

## Development Model

MEDOL connects discovery and implementation through a shared semantic model:

```text
MEDOL source
  -> EmModel
  -> Event Canvas / Domain Map / Layout Preview
  -> documentation and acceptance material
  -> CodegenModel
  -> frontend and backend generators
```

This supports an agentic, spec-driven workflow in which:

1. People and agents clarify the domain through conversation and Event Modeling.
2. The agent proposes explicit MEDOL changes instead of silently rewriting the application.
3. The editor previews the patch and keeps the human in control of applying it.
4. Semantic validation checks model structure and relationships.
5. Product requirements, software design, database design, processes, manuals, and acceptance material are derived from the reviewed model.
6. Code generators consume a normalized `CodegenModel`, keeping technical generation concerns separate from domain design.
7. New implementation knowledge can be recorded back into MEDOL as rules, examples, mappings, concepts, or hotspots.

The current modeling flow is designed around this structure:

```text
slice 1 { command, event, GWT business rules }
  -> slice 2 { read model }
  -> slice 3 { automation, command, event }
```

## Features

- Business analysis of lifecycle operations, projection eligibility profiles, direct field references, and source-linked diagnostics. Declared facts, inferred relationships, and unresolved behavior remain distinct.
- Custom Langium grammar for domain design and Event Modeling concepts.
- React Flow rendering for slices, lanes, nodes, and relationships.
- Slice columns arranged left to right by timeline/order.
- Lane-based rendering for UI, command, event, GWT, read model, automation, policy, and hotspot elements.
- Agentic conversation with persisted history, project knowledge, MEDOL patch proposals, editor diff preview, and explicit apply.
- Standard export for downstream documentation and Simulation generators.
- Context/slice-scoped model internationalization with a reusable terminology glossary for generated code and documents.
- MEDOL to `EmModel` JSON export for code generation.
- MEDOL to normalized `CodegenModel` export for frontend and backend generators.
- `config.json` to MEDOL conversion.
- MEDOL to `config.json` conversion.
- Browser UI for editing MEDOL and exporting `EmModel` JSON or `config.json`.

## Model Workspace

The studio opens in Model Canvas with one domain on a shared canvas. The domain
selector switches boards; the context selector locates a context without hiding
the other contexts in that domain. Contexts retain their boundaries and can be
collapsed individually or together. Domain overview shows slice summaries; real
relationships are remapped to the visible summaries or collapsed context headers.
No timeline is inferred from declaration order. Cross-context links remain visible
without enabling secondary relations.

Local view is an explicit drill-down into a context, concept, or slice, with detailed
nodes and optional fields. Leaving local view restores the same domain canvas.
Top-level contexts without a domain share a separate viewing scope; no synthetic
domain is written into the model. Domain selection, local-view mode, and collapsed
contexts synchronize to the preview page. Viewing state does not change business
ownership or the DSL, and graphical business editing is not added by this change.
Run `npm run test:canvas` for domain, scope, and relationship checks.

Imported built-in definitions are grouped under Built-in capabilities in both the
canvas selector and Explorer, not listed as ordinary business domains. Classification
uses loader provenance, never context names or source-name prefixes. Library contexts
remain shared across import aliases and deployments; the underlying model and
generation configuration are not regrouped. Imported definitions are read-only for
editor navigation and implementation-status controls. Local extensions keep their
own source identity and remain in the business scope instead of being hidden with
the library. A same-named user-defined context is not treated as built-in.

Business Analysis remains available. Select a context or business object to inspect
lifecycle operations, projection selection conditions, and issues requiring review.
Source actions locate the corresponding declaration without leaving analysis; canvas
actions open the related model. Model Canvas, Domain Map, and the auxiliary
Page Structure view remain available.

Analysis is read-only and does not execute commands or external ports. A matched
business eligibility profile takes precedence over the default condition, matching
the current generators; the two are not automatically combined. Missing conditions
are not business approval. Ambiguous projection references and multi-event state
assignments remain unresolved rather than silently choosing a candidate. Imported
source locations retain their file identity and are not mapped to current-editor lines.
Analysis does not certify generated implementations or live system state.

Run focused analysis tests with `npm run test:analysis`.

Business Analysis also provides **Field Sources** (upstream/downstream trails)
and **Generation Checks** (blocking references versus review warnings).
Run `npm run medol:check -- path/to/system.medol --json` for a machine-readable
pre-generation report. CodegenModel export rejects unresolved or ambiguous
explicit sources without guessing replacements. See
[Field Sources And Generation Checks](docs/field-lineage.md) for evidence levels
and limits; run `npm run test:lineage` for focused tests.

Issues & Review marks scenarios with identical declared Given/When facts and different
expected outcomes as under-specified, not contradictory. Trigger
history is not displayed as a declared current-state precondition. Multi-event
state effects remain unknown unless the model establishes their association.
See [Business Modeling Semantics](docs/modeling-semantics.md) for composition
rules, review meanings, and current expression boundaries.

[Interaction and Execution](docs/interaction-execution.md) covers generated Axon5 and Refine result observation and the Axon5 execution runtime. [ModelInference integration](docs/model-inference-execution.md) describes post-commit dispatch and shared execution profiles.

## Journey Acceptance

Run `./medol export` and use the optional Simulation target
in the application repository. See its generated `JOURNEYS.md` and
`src/journey-acceptance.mjs` for authoring, review and revision. The model
export describes possible steps, not approvals. To move a legacy reviewed
case, use an existing v1 bundle and matching model, or extract one historical
version from a workspace archive. Example using jq (zero-based history index):

```sh
jq -e '.journeys.history[0] | select(.item != null) |
  {schemaVersion:1, model, cases:[.item]}' backup.medol-workspace.json > historical.json
node simulation/src/journey-acceptance.mjs draft .medol/codegen-model.json CASE_ID new-draft.json historical.json
```

Review the new draft against current interfaces. The original archive retains
all parameter sets, preparation definitions and unsent drafts. To recover an
edited document, extract `.documents[0].markdown` with `jq -r` to a new
manual file outside generated directories. Do not trust imported approvals
without checking their provenance.

## Project Structure

For generated business-system repositories, follow the [system project layout](docs/system-project-layout.md): keep generation inputs in `.medol/`, and place backend, frontend, operations and system-level scripts alongside one another.

```text
medol/
  examples/
    federation.medol              Example MEDOL model
  src/
    language/medol.langium        Langium grammar
    lib/configToDsl.ts           config.json -> MEDOL converter
    lib/dslToConfig.ts           MEDOL -> config.json converter
    lib/emModelExport.ts         MEDOL/EmModel JSON export helpers
    lib/dslParser.ts             MEDOL parser and semantic-model adapter
    lib/flow.ts                  Domain model -> React Flow nodes and edges
    App.tsx                      Editor and canvas UI
  langium-config.json            Langium generator config
```

## Install

```bash
npm install
```

## Run The App

```bash
npm run dev
```

Open:

```text
http://localhost:5173/
```

The left panel is the MEDOL editor. The right panel is the React Flow event modeling canvas.

Use `Export EmModel` in the UI to download the current MEDOL as `em-model.json`. Use `Export config` only when an older `config.json` consumer still needs it.

## Agent Provider

The modeling assistant defaults to the local mock provider:

```bash
AGENT_PROVIDER=mock
```

To route structured agent responses through the TanStack AI OpenAI adapter on the server:

```bash
AGENT_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-5.2
```

To use MiniMax M3 through the domestic Responses API:

```bash
AGENT_PROVIDER=minimax
MINIMAX_API_KEY=...
MINIMAX_MODEL=MiniMax-M3
MINIMAX_BASE_URL=https://api.minimaxi.com/v1
```

The runtime uses TanStack AI adapters for model access. The provider must return one structured response: `answer`, `clarification`, or `medol_patch_proposal`.

Chat messages are cached in browser `localStorage` and mirrored to SQLite through the TanStack Start `/api/agent/history` route. Modeling workspaces are managed through the REST-style `/api/modeling/workspaces` API. Each workspace stores its own MEDOL document, which can contain one or more domains. Both use the same embedded SQLite database and require no separate backend service. The default database path is `data/medol.sqlite`; override it with:

```bash
MEDOL_DB_PATH=./data/medol.sqlite
```

`EVENT_MODELING_DB_PATH` and `AGENT_CHAT_DB_PATH` remain supported for existing installations.

Legacy document archives use a separate SQLite database at
`data/medol-documents.sqlite`. Override it independently with:

```bash
MEDOL_DOCUMENT_DB_PATH=./data/medol-documents.sqlite
```

The editor depends on the `ModelingWorkspaceClient` interface rather than TanStack Start directly. To move workspace management to another backend later, implement the same API contract and set:

```bash
VITE_WORKSPACE_API_BASE_URL=https://modeling-api.example.com
```

The workspace API contract is:

```text
GET    /workspaces
POST   /workspaces
GET    /workspaces/:workspaceId
PUT    /workspaces/:workspaceId
DELETE /workspaces/:workspaceId
GET    /codegen-model?workspaceId=:workspaceId
```

Workspace is the persistence boundary. A workspace owns one MEDOL document and its assistant conversation; the MEDOL document may declare multiple `domain` blocks.

When `workspaceId` is omitted, `/api/modeling/codegen-model` exports the latest updated workspace. Pass `locale` or `language` to include stored CodegenModel translations.

## Built-in Contexts

Start with [Built-in Contexts: Usage and Configuration](docs/builtin-contexts/README.md). Each built-in context has its own modeling, deployment, configuration, and limitations guide, including [business calendar](docs/builtin-contexts/business-calendar.md), [organization management](docs/builtin-contexts/organization-management.md), [system configuration](docs/builtin-contexts/system-configuration.md), [document generation](docs/builtin-contexts/document-generation.md), [archiving](docs/builtin-contexts/archiving.md), [scheduling](docs/builtin-contexts/scheduling.md), [numbering](docs/builtin-contexts/numbering.md), and [tenant management](docs/builtin-contexts/tenant-management.md).

## Built-in IAM Auth Guidance

See [Identity and Access Management](docs/builtin-contexts/identity-access-management.md) for account/role modeling, local authentication, administrator setup, Supabase, and Portal SSO. Identity source fields do not grant business permissions.

## Build

```bash
npm run build
```

## Generate Langium Artifacts

Run this after changing `src/language/medol.langium`:

```bash
npm run langium:generate
```

Generated files are written to:

```text
src/language/generated/
syntaxes/medol.tmLanguage.json
```

## Convert config.json To MEDOL

```bash
npm run config:to-medol -- ../b-config.json
```

This prints MEDOL to stdout.

## Convert MEDOL To config.json

```bash
npm run medol:to-config -- examples/federation.medol
```

This prints `config.json` content to stdout.

To save it:

```bash
npm run medol:to-config -- examples/federation.medol > config.json
```

## Export MEDOL As EmModel JSON

```bash
npm run medol:to-model -- examples/federation.medol
```

This prints the parsed `EmModel` JSON used by the renderer and newer generators.

To save it:

```bash
npm run medol:to-model -- examples/federation.medol > em-model.json
```

## Codegen Model

The toolkit now uses an internal `CodegenModel` between `EmModel` and the Martin-compatible `config.json` adapter:

```text
.medol -> EmModel -> CodegenModel -> config.json
```

`EmModel` remains the source-of-truth semantic model for the design language. `CodegenModel` is the normalized code generation view of that model. It keeps codegen-oriented information in a stable shape before it is projected into the current `config.json` format consumed by the Axon/refine generator.

`CodegenModel` covers:

- code generation metadata: `rootPackage` and optional top-level `domain`; the config adapter derives `codeGen.application` from `domain`
- contexts: id, name, title, notes, risks, decisions, metrics, and concept references
- concepts: id, name, title, owning context, states, and referenced slices
- transitions: lifecycle owner, command, event, trigger event, optional inferred `from` state, `to` state, and lifecycle-start marker
- slices: id, index, name, title, `chapter`, context, concept references, hotspots, actors, and optional state change
- elements: commands, events, readmodels, screens, processors, and specifications
- element codegen data: id, name, title, type, model context, slice, concept, fields, dependencies, `startsLifecycle`, and `listElement`
- fields: name, type, cardinality, optional/id/generated/technical/query flags, field-level `example`, and optional source metadata
- field source metadata: direct mappings and derived mappings with source paths and optional rule text
- dependencies: inbound/outbound element links with generated ids, titles, and element types
- specifications: GWT-style given/when/then data, inline business rejections, and field examples from specification examples

The existing `dslToConfig` API remains as a compatibility alias. Internally, conversion calls:

```text
modelToCodegenModel(model) -> codegenModelToConfig(codegenModel)
```

To inspect the codegen view directly:

```bash
npm run medol:to-codegen-model -- examples/fl/federation-learning.medol
```

## Model Internationalization

The model translation workflow builds a reusable terminology catalog from the reviewed MEDOL model. It translates in small units instead of sending the whole model at once:

- `Common` terms cover shared UI labels, actors, domains, and deployments.
- each context has a context-level unit for module vocabulary, business objects, value types, notes, risks, decisions, metrics, and integrations.
- each slice has its own unit for commands, events, read models, screens, processors, fields, hotspots, and business rules.

The web toolkit processes one unit per request and stores completed entries immediately, so a large model can resume from the last saved translation if a provider warning or timeout happens. Each request includes a compact glossary of previously translated terms so later slices keep terminology consistent.

Use Download i18n to retrieve stored model translations. Legacy glossaries remain readable.

## Project documents

Use the code generator's `docs` target with `mode: documentation` for the nine
standard Markdown outputs. Set `generators.docs.kinds` to select a subset or
omit it for the complete set. Refresh with `./medol export` and
`./medol generate --target docs` after enabling the target. Generated files,
section references and use-case snapshots belong to the business project.

Declare the overall business journey in the domain model. Stages are named business activities owned by contexts; `from`/`to` declares their actual order, alternatives, and loops. The diagram does not infer a sequence from context declaration order or event links.

```medol
domain Example {
  context Accounts {}
  context Training {}
  userJourney MainJourney {
    stage OnboardOrganization in Accounts
    stage RunTraining in Training
    from OnboardOrganization to RunTraining
    from RunTraining to RunTraining when "More rounds required"
  }
}
```

## MEDOL Example

```medol
domain FederationLearningPlatform {
context FederationLearning {
  slice CreateFederation {
    startsLifecycle
    actor Admin
    ui CreateFederationScreen

    command CreateFederation {
      federationId: UUID id generated technical
      federationName: String
      description: String
      governancePolicyId: UUID
      minimumParticipantCount: Int
    }

    event FederationCreated {
      federationId: UUID id technical
      federationName: String
      description: String
      governancePolicyId: UUID
      minimumParticipantCount: Int
    }

    state Draft

    specification "Create federation with valid governance" {
      when CreateFederation
      then FederationCreated
    }
  }

  slice FederationOverview {
    reactsTo FederationCreated

    readmodel FederationList[] {
      federationId: UUID id
      federationName: String
      status: String
      subscribe FederationCreated
    }
  }

  slice AutoActivateFederation {
    reactsTo FederationCreated

    automation ActivateNewFederation {
      condition status == "Draft"
      emits ActivateFederation
    }

    command ActivateFederation {
      federationId: UUID id
      activateReason: String?
    }

    event FederationActivated {
      federationId: UUID id
      activateReason: String?
      status: String
    }
  }

  concept Federation {
    state Draft
    state Active
    slice CreateFederation
    slice FederationOverview
    slice AutoActivateFederation
  }
}
}
```

## MEDOL Concepts

- `domain`: A top-level domain that groups one or more modeling contexts.
- `context`: A bounded modeling context inside a domain. Legacy files may still start with `context`.
- `type`: A reusable context-level value type. It carries field-level `format`, `length`, `range`, `matches`, or `oneOf` constraints.
- `concept`: A named business concept shared by context-level slices. It declares the concept's states and groups related behavior through slice references.
- `slice`: A timeline column in the event modeling board.
- `state`: Inside a concept, declares an allowed lifecycle state; inside a slice, declares that slice's resulting state.
- `tags`: Selection values used to identify the concept instance involved in a slice. Tag expressions may normalize or derive values.
- `startsLifecycle`: Marks the entry slice that begins a business concept lifecycle.
- `ui`: A screen or view reference.
- `command`: A user or automation intent.
- `event`: A domain fact produced by a command.
- `specification`: GWT-style business rule node.
- `rule """..."""`: Optional multi-line domain meaning for a specification.
- `expression`: Optional machine-readable business invariants for a specification: single-field `unique Path`, composite `unique (Path, Path, ...)`, and `assert`.
- `scenario`: A concrete Given-When-Then example that verifies its containing specification.
- `then reject "description"`: An expected business rejection for a specification. Rejections are inline outcomes, not separately declared domain elements.
- `readmodel`: A read model updated by events. Use `readmodel Name[]` to export it as a collection read model with `listElement: true`. The legacy `projection` keyword is accepted only for migration.
- `automation`: A process that reacts to events and emits commands.
- `reactsTo`: Declares a response to an event. Matching automation `on` or projection `subscribe` declarations determine targets; otherwise exactly one unbound response target is required. Declaration order never selects a target. Legacy same-owner lifecycle guard inference remains for compatibility, but secondary-event states are no longer guessed from names; unresolved guard states block export. See [Reaction Binding and Lifecycle Compatibility](docs/modeling-semantics.md#reaction-binding).
- `subscribe`: Declares that a read model subscribes to an event.
- `emits`: Declares that an automation emits a command.
- `for each Source.collection as item`: Declares event automation fan-out. The automation emits one command per collection item, and command fields may map from `item.field`.

## Cross-context event references

Use `Context.Event` in `subscribe`, `reactsTo`, and automation `on` declarations to select a publisher. A short event name resolves locally first, then to a unique declaration across contexts. If several publishers match, qualify the name. An explicit context must declare the event.

```medol
readmodel Summary[] {
  itemId: UUID id from North.Started.itemId, South.Started.itemId
  northLabel: String? from North.Started.payload.label
  southLabel: String? from South.Started.payload.label
  received: DateTime from North.Started.metadata.timestamp
  subscribe North.Started
  subscribe South.Started
}
```

Each event updates only its own mapped fields. CodegenModel records the event ID, context, name, original path and member path in `field.source.eventRefs` so generators can distinguish publishers even when their event and slice names match.

## Read model query grants

A read model can grant query actions to actors declared on slices in any context.

```medol
context Directory {
  slice Entries {
    actor Manager
    readmodel Entries[] {
      entryId: UUID id
      allow Manager read list
      allow Operator list
    }
  }
}
context Requests {
  slice Pick {
    actor Operator
    command Pick { entryId: UUID from Entries.entryId }
  }
}
```

The first `allow` replaces context-wide default query grants for that view. Use one declaration per actor. `list` enables collection queries and `read` enables individual records. Neither action grants command execution or relaxes an `access` policy. Declare both actions for an actor who needs both.

MEDOL checks command field sources and named `ui Entries list` or `ui Entries detail` screens against the declared actors. A collection selector requires `list`, a single-record source requires `read`. Missing explicit grants, unknown actors, duplicate actions and conflicting IAM keys block generation. Legacy views retain their context defaults. A missing cross-context default produces a warning without adding a grant. CodegenModel carries `queryGrants` on the read model and reports the checked dependencies in `queryAccessChecks`.

## Field Syntax

```text
import "./shared-types.medol"

type Email = String {
  format email
}

type OrganizationName = String {
  length 2..100
  matches "^[A-Za-z ]+$"
}

type OrganizationType = String {
  oneOf "Company", "University"
}

enum OrganizationStatus {
  Active
  Suspended
}

value Address {
  street: String
  city: String
  postalCode: String
}

fieldName: Type
fieldName: Type?
fieldName: Type[]
fieldName: Type[]?
currentStatus: TrainingJob.State
fieldName: Type id generated technical query
adapterValue: Type portOutput
fieldName: String dictionary "RUNTIME_ORCHESTRATOR_VERSION"
fieldName: Type { example "A readable sample value." }
copiedName: Type from UpstreamElement.sourceName
computedName: Type derived
computedName: Type derived from Concept.policy
computedName: Type derived { from Concept.state, Command.input rule "Explain the domain rule." example "42" }
```

Automation fan-out:

```text
automation GeneratePlanForSelectedRuntime {
  on TrainingRoundStarted
  for each TrainingRoundStarted.selectedParticipants as participant
  emits GenerateParticipantExecutionPlan
}

command GenerateParticipantExecutionPlan {
  runtimeId: UUID from participant.runtimeId
  organizationId: UUID from participant.organizationId
}
```

Fields without `?` are required. `type` defines constrained scalar values, `enum` defines a closed business vocabulary, and `value` defines a structured value object without identity. Reusable value types carry intrinsic field validity; specifications carry business invariants that depend on domain meaning, state, or other instances.

A short type name resolves in its declaring context. Use `Context.Type` to reference a scalar, enum or structured value in another context. Nested fields and inherited constraints resolve in the context that declares each type. For example, `snapshot.mode` below uses `Acquisition.Mode` even if `Evidence` defines its own `Mode`.

```medol
context Acquisition {
  enum Mode { Manual Automatic }
  type FrameCount = Int
  value Snapshot { mode: Mode count: FrameCount }
}
context Evidence {
  type SavedCount = Acquisition.FrameCount
  value Capture { snapshot: Acquisition.Snapshot mode: Acquisition.Mode }
}
```

CodegenModel preserves the field type spelling and adds `typeRef` with `context`, `name`, `id` and `kind` (`VALUE_TYPE`, `ENUM` or `CONCEPT_STATE`). A state reference identifies the owning concept. A scalar derived from another scalar carries `baseTypeRef`. Built-in primitives have no reference. Include the referenced definitions in the generation target.

Use `enum` or scalar `oneOf` when the allowed values are a stable, closed part of the domain model. Use `dictionary "CODE"` when the values are operational data that users maintain at runtime. A dictionary-backed field stores the selected dictionary item's `valueCode`; UI generators can resolve labels by querying a standard `DictionaryValueCatalog` filtered by `dictionaryCode`.

A concept that declares lifecycle states also exposes a generated enum type named `Owner.State`. For example, `currentStatus: TrainingJob.State` stores one of the states declared by `TrainingJob`. The codegen model keeps the qualified field type while the owning concept supplies the enum values through its `states` declaration.

Imports are resolved relative to the importing file by the MEDOL CLI. Files may contribute fragments to the same domain and context; the compiler merges them before semantic validation. Generated IDs use fully qualified semantic paths, so moving a declaration between imported files or changing file order does not change its ID.

MEDOL also supports built-in model imports. The built-ins currently include `identity-access-management`, `dictionary-maintenance`, and `file-upload`. Use `deploy` to place the imported context into a deployment module:

```text
import identity-access-management as Iam deploy FederationLearningSupport
import dictionary-maintenance as PlatformDictionary deploy FederationLearningSupport
import file-upload as PlatformFileUpload deploy FederationLearningSupport
```

If `deploy` is omitted, the imported built-in is generated as its own deployment using its canonical context name. The `as` alias is parsed for model readability and future qualified references; the built-in context keeps its canonical name so generated packages remain stable.

## Semantic Validation

MEDOL validates the parsed model before preview and model export. Diagnostics cover:

- duplicate domains, contexts, types, concepts, slices, states, tags, elements, fields, scenarios, and assignments
- unknown field types, unknown value-type base types, cyclic scalar or structured value definitions, invalid enum examples, and incompatible `oneOf` literals
- invalid constraint bounds, invalid regular expressions, and constraints applied to incompatible base types
- invalid concept lifecycle starts and resulting states that were not declared
- missing or ambiguous Concept Slice references and Slices assigned to multiple Concepts
- unknown Tag fields and Tag expressions that reference missing fields
- unresolved command/event relationships such as `reactsTo`, `subscribe`, policy, automation, and GWT references
- invalid `unique` targets, incompatible `assert` operands, unknown example fields, and incompatible example literals

String, numeric, Boolean, and `null` literals are type checked. `null` is accepted only for fields declared with `?`.
The `medol:to-codegen-model` and `medol:to-config` commands stop with a validation error instead of exporting an invalid generation model.

Supported field attributes:

- `id`: Marks the field as an identity field for command routing, events, read models, or concept selection.
- `generated`: Marks a command field whose value is generated by the application instead of entered by the user.
- `technical`: Marks metadata or implementation-facing fields that are still part of the model contract.
- `query`: Marks a read/query access field.
- `display`: Marks the preferred human-readable label field for generated UI selectors.
- `uploadFile`: Marks a command field that carries browser file upload content to a generated multipart endpoint.
- `file`: Marks a command field that stores a staged file reference selected by the UI.
- `portOutput`: Marks an event field produced by an external port adapter result rather than copied from the command or state.

Use `portOutput` on event fields when a `port` slice delegates work to an adapter and the adapter creates a value that must be recorded in the resulting event. For example, a runtime engine adapter may create `runtimeEngineJobId` only after submitting a job. That field should not be forced into the triggering command as an empty placeholder; model it as:

```text
slice StartRoundExecution {
  port

  command StartRoundExecution {
    executionPlanId: UUID
  }

  event RoundExecutionStarted {
    executionPlanId: UUID
    runtimeEngineJobId: String portOutput
  }
}
```

Code generators should expose `runtimeEngineJobId` on the port success result and write the event from `portResult.runtimeEngineJobId`.

Field mappings:

- `from`: Maps a field directly from one or more upstream element or field paths.
- `derived`: Marks a field produced from a domain rule or concept state rather than copied input.
- `{ example "..." }`: Stores a field-level example value apart from specification examples.
- `derived { from ... rule "..." example "..." }`: Keeps derivation metadata with the field. MEDOL-to-config writes sources and rules as field `mappings`.

Cardinality:

- no suffix: single value
- `?`: optional value
- `[]`: list value
- `[]?`: optional list value

业务报表内置能力：参见[使用与配置](docs/builtin-contexts/reporting.md)，支持版本化定义、Provider 查询与受控 CSV 导出。
