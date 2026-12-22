import { compileSequencing, type CodegenSequencing, type SequenceDeclaration } from './codegenSequencing';
export { validateCodegenSequencing, type CodegenSequencing, type CodegenSequenceBinding } from './codegenSequencing';
import { eventIndex, unresolvedEvents } from './eventReferences';
import { queryAccess } from './queryAccess';
import { accessPolicyDiagnostics } from './accessPolicies';
import {resolveAgentAssistance, type AgentAssistanceContract} from './agentAssistance';
import { resolveModelIntegration, type ModelIntegrationContract } from './modelIntegration';
import { aiPortDiagnostics, resolveAiPort, type AiPortBinding } from './aiPort';
import type { EmCapabilityProvider, EmDictionaryProvider, EmElement, EmField, EmModel, EmSlice } from './model';
import { allContextSlices } from './dslParser';
import { humanize } from './name';
import { coveredSpecificationExpressions } from './specificationCoverage';
import type { TenantCapability } from './tenantCapability';
import { resolveTenantCapability } from './tenantCapability';
import type { CodegenMetadata } from './codegenProvenance';
import { reactionDiagnostics } from './reactionSemantics';
import { analyzeFieldLineage, FieldSourceValidationError } from './fieldLineage';

export interface CodegenModel {
  userJourneys?: CodegenUserJourney[];
  relationships?: Array<{ source: string; target: string; label: string }>;
  queryAccessChecks?: import('./queryAccess').QueryAccessCheck[];
  modelIntegration?: ModelIntegrationContract;
  agentAssistance?: AgentAssistanceContract;
  scheduling?: { context: string; targets: Array<{key: string; context: string; command: string; occurrenceField: string; scheduledAtField?: string}> };
  archiving?: { context: string };
  organizationManagement?: { context: string };
  reporting?: { context: string };
  businessCalendar?: { context: string };
  systemConfiguration?: { context: string };
  capabilityImports: NonNullable<EmModel['capabilityImports']>;
  documentGeneration?: { context: string };
  numbering?: { context: string };
  metadata?: CodegenMetadata;
  tenancy?: TenantCapability;
  operationAudit?: { context: string; readModel: string };
  rootPackage: 'tech.medo';
  domain?: string;
  domains?: Array<{ id: string; name: string; title: string; defaultAccessPolicy?: string; contexts: Array<{ id: string; name: string; title: string }> }>;
  deployments?: Array<{ id: string; name: string; title: string; domain?: string; contexts: Array<{ id: string; name: string; title: string }> }>;
  frontendApplications?: CodegenFrontendApplication[];
  locales?: string[];
  defaultLocale?: string;
  translations?: Record<string, Record<string, string>>;
  dataAccess?: { enabled: true };
  accessPolicies?: CodegenAccessPolicy[];
  defaultAccessPolicy?: string;
  contexts: CodegenContext[];
  valueTypes: CodegenValueType[];
  aggregates: CodegenAggregate[];
  concepts: CodegenConcept[];
  transitions: CodegenTransition[];
  actors: CodegenActor[];
  slices: CodegenSlice[];
  externalSystems: CodegenExternalSystem[];
  capabilityExtensions?: CodegenCapabilityExtension[];
}

export interface CodegenAccessPolicy {
  id: string;
  name: string;
  title: string;
  domain?: string;
  rules: CodegenAccessPolicyRule[];
}

export type CodegenAccessPolicyRule =
  | { kind: 'fields'; fields: string[] }
  | import('./model').EmAccessScopeRule;

export interface CodegenCapabilityExtension {
  target: string;
  domain?: string;
  context?: string;
  providers: CodegenCapabilityProvider[];
  actors: string[];
}

export interface CodegenCapabilityProvider {
  capability: string;
  kind: string;
  source?: string;
  mappings: Record<string, string>;
}

export interface CodegenFrontendApplication {
  id: string;
  name: string;
  title: string;
  domain?: string;
  contexts: CodegenFrontendApplicationContext[];
}

export interface CodegenFrontendApplicationContext {
  id: string;
  name: string;
  title: string;
  backend?: string;
  slices?: Array<{ id: string; name: string; title: string }>;
}

export interface CodegenUserJourney {
  id: string;
  name: string;
  title: string;
  domain?: string;
  context?: string;
  actor?: string;
  stages: Array<{ id: string; name: string; context: string; contextId?: string }>;
  transitions: Array<{ source: string; target: string; condition?: string }>;
}

export interface CodegenContext {
  standaloneElements?: Array<Omit<CodegenElement, 'slice' | 'type'> & {
    type: 'READMODEL' | 'PROCESSOR' | 'INTEGRATION';
    source?: string;
    target?: string;
  }>;
  id: string;
  name: string;
  title: string;
  domain?: string;
  notes: string[];
  risks: string[];
  decisions: string[];
  metrics: string[];
  valueTypes: Array<{ id: string; name: string; title: string; kind: 'scalar' | 'enum' | 'object' }>;
  aggregates: Array<{ id: string; name: string; title: string }>;
  concepts: Array<{ id: string; name: string; title: string; states: string[] }>;
  externalSystems: Array<{ id: string; name: string; title: string }>;
  slices: Array<{ id: string; name: string; title: string }>;
}

export interface CodegenExternalSystem {
  id: string;
  name: string;
  title: string;
  context: string;
  kind?: string;
  protocol?: string;
  endpoint?: CodegenExternalEndpoint;
  capabilities: CodegenExternalCapability[];
}

export interface CodegenExternalEndpoint {
  type: 'config';
  key: string;
}

export interface CodegenExternalCapability {
  type: 'command' | 'event';
  name: string;
  title: string;
}

export type CodegenValueTypeConstraint =
  | { kind: 'format'; format: string }
  | { kind: 'length'; min: number; max: number }
  | { kind: 'range'; min: number; max: number }
  | { kind: 'matches'; pattern: string }
  | { kind: 'oneOf'; values: Array<string | number | boolean | null> };

export interface CodegenTypeRef {
  kind: 'VALUE_TYPE' | 'ENUM' | 'CONCEPT_STATE';
  context: string;
  name: string;
  id: string;
}

export interface CodegenValueType {
  baseTypeRef?: CodegenTypeRef;
  id: string;
  name: string;
  title: string;
  context: string;
  kind: 'scalar' | 'enum' | 'object';
  baseType: string;
  constraints: CodegenValueTypeConstraint[];
  values: string[];
  fields: CodegenField[];
}

export interface CodegenConcept {
  id: string;
  name: string;
  title: string;
  context: string;
  states: string[];
  slices: Array<{ id: string; name: string; title: string }>;
}

export interface CodegenAggregate {
  id: string;
  name: string;
  title: string;
  context: string;
  fields: [];
  states: string[];
}

export interface CodegenActor {
  id: string;
  name: string;
  title: string;
}

export interface CodegenTransition {
  id: string;
  context: string;
  owner: CodegenTransitionOwner;
  slice: { id: string; name: string; title: string };
  command?: { id: string; name: string; title: string };
  event?: { id: string; name: string; title: string };
  trigger?: { id: string; name: string; title: string };
  from?: string;
  fromStates?: string[];
  triggers?: Array<{ id: string; name: string; title: string }>;
  /** Absent for a lifecycle guard that preserves the current state. */
  to?: string;
  startsLifecycle: boolean;
}

export interface CodegenTransitionOwner {
  id: string;
  type: 'concept' | 'aggregate';
  name: string;
  title: string;
}

export interface CodegenSlice {
  startsLifecycle?: boolean;
  id: string;
  index: number;
  name: string;
  title: string;
  chapter: string;
  context: string;
  aggregate?: CodegenAggregateRef;
  tags: CodegenSliceTag[];
  port?: boolean;
  aiPort?: AiPortBinding;
  concepts: string[];
  commands: CodegenElement[];
  events: CodegenElement[];
  readmodels: CodegenElement[];
  screens: CodegenElement[];
  processors: CodegenElement[];
  specifications: CodegenSpecification[];
  actors: CodegenActor[];
  hotspots: string[];
  stateChange?: CodegenStateChange;
}

export interface CodegenSliceTag {
  name: string;
  expression?: string;
}

export interface CodegenAggregateRef {
  id: string;
  name: string;
  title: string;
}

export interface CodegenElement {
  sequencing?: CodegenSequencing;
  projectionExtension?: { capability: 'system-notification'; role: 'catalog' | 'summary'; batchEventId: string };
  id: string;
  name: string;
  title: string;
  type: CodegenElementType;
  modelContext: string;
  slice: string;
  aggregate?: CodegenAggregateRef;
  fields: CodegenField[];
  resultFields?: CodegenField[];
  clientEffect?: CodegenClientEffect;
  dependencies: CodegenDependency[];
  startsLifecycle?: boolean;
  port?: boolean;
  listElement?: boolean;
  todo?: boolean;
  sync?: boolean;
  syncSource?: string;
  syncFilters?: CodegenSyncFilter[];
  queryGrants?: import('./model').EmQueryGrant[];
  accessPolicy?: string;
  accessPolicyInherited?: boolean;
  accessBindings?: Record<string, string>;
  accessRules?: import('./model').EmAccessScopeRule[];
  eligibility?: CodegenEligibility[];
  metadata?: Record<string, string>;
  ui?: CodegenUi;
  dictionaryProvider?: CodegenDictionaryProvider;
  capabilityProviders?: CodegenCapabilityProvider[];
  exportable?: CodegenExportable;
  importable?: CodegenImportable;
  notifiable?: CodegenNotifiable;
}

export type CodegenElementType = 'COMMAND' | 'EVENT' | 'SCREEN' | 'READMODEL' | 'PROCESSOR' | 'SPECIFICATION';

export interface CodegenSyncFilter {
  target: string;
  source: string;
}

export interface CodegenExportable {
  capability?: string;
}

export interface CodegenImportable {
  capability?: string;
}

export interface CodegenNotifiable {
  capability?: string;
}

export interface CodegenEligibility {
  profile?: string;
  operator: 'AND';
  conditions: CodegenEligibilityCondition[];
}

export interface CodegenEligibilityCondition {
  left: string;
  operator: '>' | '<' | '>=' | '<=' | '==' | '!=';
  right: string | number | boolean | null;
  rightReference?: string;
}

export interface CodegenField {
  typeRef?: CodegenTypeRef;
  numbering?: { capability: string; rule: string };
  name: string;
  type: string;
  example?: string;
  dictionary?: string;
  cardinality: 'Single' | 'Multiple';
  optional: boolean;
  idAttribute: boolean;
  generated: boolean;
  technicalAttribute: boolean;
  query: boolean;
  display: boolean;
  uploadFile: boolean;
  file: boolean;
  portOutput: boolean;
  source?: CodegenFieldSource;
}

export interface CodegenFieldSource {
  eventRefs?: Array<{path: string; id: string; context: string; name: string; members: string[]}>;
  calculation?: import('./model').EventCalculation;
  kind: 'direct' | 'derived';
  from: string[];
  rule?: string;
  lookup?: CodegenDerivedLookup;
}

export interface CodegenDerivedLookup {
  key?: string;
  keys?: string[];
  sourceEvent?: string;
  sourceField?: string;
  targetField?: string;
  cacheProjection?: string;
  cacheStrategy?: string;
  missingValuePolicy?: string;
}

export interface CodegenDictionaryProvider {
  name: string;
  code?: string;
  value?: string;
  label?: string;
  active?: string;
  state?: string;
  order?: string;
}

export interface CodegenClientEffect {
  type: CodegenClientEffectType;
  options?: Record<string, string>;
}

export type CodegenClientEffectType =
  | 'download'
  | 'export'
  | 'import'
  | 'navigate'
  | 'openExternal'
  | 'copy'
  | 'revealSecret'
  | 'asyncJob'
  | 'stream'
  | 'preview'
  | 'print'
  | 'share';

export interface CodegenUi {
  type?: CodegenUiType;
}

export type CodegenUiType =
  | 'list'
  | 'detail'
  | 'form'
  | 'dialog'
  | 'drawer'
  | 'confirm'
  | 'wizard'
  | 'inline'
  | 'background';

export interface CodegenDependency {
  context?: string;
  name?: string;
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  title: string;
  elementType: string;
}

export interface CodegenStateChange {
  event?: string;
  eventId?: string;
  to: string;
}

export interface CodegenSpecification {
  id: string;
  chapter: string;
  sliceName: string;
  title: string;
  specification?: string;
  rule?: string;
  expressions: string[];
  validates: string[];
  given: CodegenSpecificationElement[];
  when: CodegenSpecificationElement[];
  then: CodegenSpecificationElement[] | CodegenSpecificationReject;
}

export interface CodegenSpecificationElement {
  title: string;
  id: string;
  type: 'COMMAND' | 'EVENT';
  fields: Array<{ name: string; example?: string }>;
}

export interface CodegenSpecificationReject {
  title: string;
  id: string;
  description: string;
  outcome?: 'REJECT' | 'ERROR';
}

export const modelToCodegenModel = (model: EmModel): CodegenModel => {
  const sequenceErrors = model.diagnostics.filter(message => / sequence: |duplicate sequence declaration/.test(message));
  if (sequenceErrors.length) throw new Error(sequenceErrors.join('\n'));
  const eventErrors = unresolvedEvents(model);
  if (eventErrors.length) throw new Error(eventErrors.join('\n'));
  const aiDiagnostics = aiPortDiagnostics(model);
  if (aiDiagnostics.length) throw new Error(aiDiagnostics.join('\n'));
  const queries = queryAccess(model);
  const accessErrors = [...accessPolicyDiagnostics(model), ...queries.errors];
  if (accessErrors.length) throw new Error(accessErrors.join('\n'));
  const modelIntegration = resolveModelIntegration(model);
  const agentAssistance = resolveAgentAssistance(model);
  validateNumbering(model);
  if (model.capabilityImports?.some(i => i.name === 'BusinessCalendar') && model.capabilityImports?.some(i => i.name === 'TenantManagement')) throw new Error('Business calendar does not support tenancy yet.');
  if (model.capabilityImports?.some(i => i.name === 'OrganizationManagement') && model.capabilityImports?.some(i => i.name === 'TenantManagement')) throw new Error('Organization management does not support tenancy yet.');
  const lineage = analyzeFieldLineage(model);
  if (lineage.diagnostics.some((item) => item.severity === 'error')) throw new FieldSourceValidationError(lineage);
  const invalidReactions = reactionDiagnostics(model);
  if (invalidReactions.length) throw new Error(invalidReactions.join('\n'));
  const runtime = resolveTenantCapability(model);
  if (runtime.diagnostics.length) throw new Error(runtime.diagnostics.join('\n'));
  const aggregateRecords = new Map<string, CodegenAggregate>();
  const actorRecords = new Map<string, CodegenActor>();
  const elementsById = new Map<string, EmElement>();
  const domainByContextId = new Map<string, string>();
  const defaultAccessPolicyByContextId = new Map<string, string>();
  const contextByName = new Map(model.contexts.map((contextItem) => [contextItem.name, contextItem]));
  const readmodelsByReference = new Map<string, EmElement>();

  for (const domain of model.domains) {
    for (const contextItem of domain.contexts) {
      domainByContextId.set(contextItem.id, domain.name);
      if (domain.defaultAccessPolicy) {
        defaultAccessPolicyByContextId.set(contextItem.id, domain.defaultAccessPolicy);
      }
    }
  }

  for (const contextItem of model.contexts) {
    for (const aggregate of contextItem.aggregates) {
      aggregateRecords.set(aggregate.id, {
        id: stableId('aggregate', aggregate.id),
        name: aggregate.name,
        title: humanize(aggregate.name),
        context: contextItem.name,
        fields: [],
        states: aggregate.states
      });

    }

    for (const element of contextItem.looseElements) elementsById.set(element.id, element);
    for (const slice of allContextSlices(contextItem)) {
      for (const element of slice.elements) {
        elementsById.set(element.id, element);
        if (element.kind === 'readmodel') {
          readmodelsByReference.set(element.name, element);
          readmodelsByReference.set(`${contextItem.name}.${element.name}`, element);
        }
        if (element.kind === 'actor') {
          actorRecords.set(`${contextItem.id}:${element.name}`, {
            id: stableId('actor', `context/${contextItem.name}/actor/${element.name}`),
            name: element.name,
            title: humanize(element.name)
          });
        }
      }
    }
  }

  const events = eventIndex(model);
  const elementsByReference = new Map<string, EmElement>();
  for (const context of model.contexts) for (const slice of allContextSlices(context)) {
    for (const element of slice.elements.filter(e => e.kind === 'gwt')) {
      const metadata = element.metadata ?? {};
      for (const [key, name] of Object.entries(metadata)) {
        if (key !== 'then' && !/^given\d+$/.test(key)) continue;
        const event = events.resolve(context.id, name)?.element;
        if (event) elementsByReference.set(`${element.id}:event:${name}`, event);
      }
    }
  }
  for (const edge of model.edges) {
    if (edge.label !== 'when') continue;
    const command = elementsById.get(edge.source);
    if (command) elementsByReference.set(`${edge.target}:command:${command.name}`, command);
  }

  const dependenciesByElementId = buildDependencies(model, elementsById, elementsByReference);
  const capabilityProvidersByReadModel = capabilityProvidersByReadModelReference(model);
  const slices: CodegenSlice[] = [];

  for (const contextItem of model.contexts) {
    for (const aggregate of contextItem.aggregates) {
      const aggregateRef = toCodegenAggregateRef(aggregate);
      for (const slice of aggregate.slices) {
        slices.push(toCodegenSlice(
          slice,
          aggregateRef,
          contextItem.name,
          slices.length,
          dependenciesByElementId,
          elementsByReference,
          readmodelsByReference,
          capabilityProvidersByReadModel,
          contextItem.concepts.filter((concept) => concept.sliceIds.includes(slice.id)).map((concept) => concept.name),
          defaultAccessPolicyByContextId.get(contextItem.id) ?? model.defaultAccessPolicy,
          resolveAiPort(slice, model)
        ));
      }
    }
    for (const slice of contextItem.slices) {
      slices.push(toCodegenSlice(
        slice,
        undefined,
        contextItem.name,
        slices.length,
        dependenciesByElementId,
        elementsByReference,
        readmodelsByReference,
        capabilityProvidersByReadModel,
          contextItem.concepts.filter((concept) => concept.sliceIds.includes(slice.id)).map((concept) => concept.name),
          defaultAccessPolicyByContextId.get(contextItem.id) ?? model.defaultAccessPolicy,
          resolveAiPort(slice, model)
      ));
    }
  }

  // Bind the built-in implementation only for explicit imports (including aliases).
  if (model.capabilityImports?.some(i => i.name === 'SystemNotification')) {
    const notification = slices.filter(s => s.context === 'SystemNotification');
    const event = notification.flatMap(s => s.events).find(e => e.name === 'AllSystemNotificationsRead');
    if (event) for (const rm of notification.flatMap(s => s.readmodels)) {
      const role = rm.name === 'SystemNotificationCatalog' ? 'catalog'
        : rm.name === 'SystemNotificationSummary' ? 'summary' : undefined;
      if (role) rm.projectionExtension = {capability: 'system-notification', role, batchEventId: event.id};
    }
  }

  // Structural links retain the declared relation. Runtime dependencies also
  // include inferred links and intentionally deduplicate pairs of endpoints.
  const references = new Map<string, string>();
  for (const context of model.contexts) {
    for (const element of [...context.looseElements, ...allContextSlices(context).flatMap(slice => slice.elements)]) {
      if (element.kind === 'hotspot' || element.kind === 'aggregate') continue;
      const key = element.kind === 'actor' ? `context/${context.name}/actor/${element.name}` : element.id;
      references.set(element.id, stableId(element.kind, key));
    }
  }
  const relationships = model.edges.flatMap(edge => {
    const source = references.get(edge.source);
    const target = references.get(edge.target);
    return source && target && edge.label ? [{source, target, label: edge.label}] : [];
  });
  const exported: CodegenModel = {
    ...(relationships.length ? {relationships} : {}),
    ...(model.userJourneys?.length ? {userJourneys: model.userJourneys.map(journey => ({
      id: stableId('journey', journey.id),
      name: journey.name,
      title: humanize(journey.name),
      ...(journey.domain ? {domain: model.domains.find(domain => domain.id === journey.domain)?.name ?? journey.domain} : {}),
      ...(journey.context ? {context: journey.context} : {}),
      ...(journey.actor ? {actor: journey.actor} : {}),
      stages: journey.stages.map(stage => ({
        id: stableId('stage', stage.id), name: stage.name, context: stage.context,
        ...(stage.contextId ? {contextId: stableId('context', stage.contextId)} : {})
      })),
      transitions: journey.transitions.map(link => ({
        source: stableId('stage', link.source), target: stableId('stage', link.target),
        ...(link.condition !== undefined ? {condition: link.condition} : {})
      }))
    }))} : {}),
    ...(queries.checks.length ? {queryAccessChecks: queries.checks} : {}),
    rootPackage: 'tech.medo',
    ...(model.domains[0] ? { domain: model.domains[0].name } : {}),
    ...(model.domains.length
      ? {
          domains: model.domains.map((domain) => ({
            id: stableId('domain', domain.id),
            name: domain.name,
            title: humanize(domain.name),
            ...(domain.defaultAccessPolicy ? { defaultAccessPolicy: domain.defaultAccessPolicy } : {}),
            contexts: domain.contexts.map((contextItem) => ({
              id: stableId('context', contextItem.id),
              name: contextItem.name,
              title: humanize(contextItem.name)
            }))
          }))
        }
      : {}),
    ...(model.deployments.length
      ? {
          deployments: model.deployments.map((deployment) => ({
            id: stableId('deployment', deployment.id),
            name: deployment.name,
            title: humanize(deployment.name),
            ...(deployment.domain ? { domain: deployment.domain } : {}),
            contexts: deployment.contexts.map((contextName) => {
              const contextItem = contextByName.get(contextName);
              return {
                id: stableId('context', contextItem?.id ?? contextName),
                name: contextName,
                title: humanize(contextName)
              };
            })
          }))
        }
      : {}),
    ...(model.frontendApplications.length
      ? {
          frontendApplications: model.frontendApplications.map((application) => ({
            id: stableId('frontend', application.id),
            name: application.name,
            title: humanize(application.name),
            ...(application.domain ? { domain: application.domain } : {}),
            contexts: toFrontendApplicationContexts(application, contextByName)
          }))
        }
      : {}),
    ...(model.capabilityImports?.some(i => i.name === 'DataAccess') ? { dataAccess: { enabled: true as const } } : {}),
    ...(model.accessPolicies.length
      ? {
          accessPolicies: model.accessPolicies.map((policy) => ({
            id: stableId('access-policy', policy.id),
            name: policy.name,
            title: humanize(policy.name),
            ...(policy.domain ? { domain: policy.domain } : {}),
            rules: policy.rules
          }))
        }
      : {}),
    ...(model.defaultAccessPolicy ? { defaultAccessPolicy: model.defaultAccessPolicy } : {}),
    ...(runtime.capability ? { tenancy: runtime.capability } : {}),
    contexts: model.contexts.map((contextItem) => ({
      ...(contextItem.looseElements.length ? {
        standaloneElements: contextItem.looseElements.map(element => {
          if (element.kind === 'integration') {
            return {
              id: stableId('integration', element.id), type: 'INTEGRATION' as const,
              name: element.name, title: humanize(element.name), modelContext: contextItem.name,
              source: element.fields.find(field => field.name === 'source')?.type,
              target: element.fields.find(field => field.name === 'target')?.type,
              fields: [], dependencies: []
            };
          }
          const type = element.kind === 'readmodel' ? 'READMODEL' : 'PROCESSOR';
          const {slice: _slice, ...definition} = toCodegenElement(element, type, undefined,
            contextItem.name, '', dependenciesByElementId, false, element.ui, false,
            readmodelsByReference, capabilityProvidersByReadModel);
          return {...definition, type} as const;
        })
      } : {}),
      id: stableId('context', contextItem.id),
      name: contextItem.name,
      title: humanize(contextItem.name),
      ...(domainByContextId.get(contextItem.id) ? { domain: domainByContextId.get(contextItem.id) } : {}),
      notes: contextItem.notes,
      risks: contextItem.risks,
      decisions: contextItem.decisions,
      metrics: contextItem.metrics,
      valueTypes: contextItem.valueTypes.map((valueType) => ({
        id: stableId('type', valueType.id),
        name: valueType.name,
        title: humanize(valueType.name),
        kind: valueType.kind
      })),
      aggregates: contextItem.aggregates.map(toCodegenAggregateRef),
      concepts: contextItem.concepts.map((concept) => ({
        id: stableId('concept', concept.id),
        name: concept.name,
        title: humanize(concept.name),
        states: concept.states
      })),
      externalSystems: contextItem.externalSystems.map((external) => ({
        id: stableId('external', external.id),
        name: external.name,
        title: humanize(external.name)
      })),
      slices: contextItem.slices.map(toCodegenSliceRef)
    })),
    valueTypes: model.contexts.flatMap((contextItem) => contextItem.valueTypes.map((valueType) => ({
      id: stableId('type', valueType.id),
      name: valueType.name,
      title: humanize(valueType.name),
      context: contextItem.name,
      baseType: valueType.baseType,
      kind: valueType.kind,
      constraints: valueType.constraints,
      values: valueType.values,
      fields: valueType.fields.map((field) => toCodegenField(field))
    }))),
    aggregates: [...aggregateRecords.values()],
    concepts: model.contexts.flatMap((contextItem) => contextItem.concepts.map((concept) => ({
      id: stableId('concept', concept.id),
      name: concept.name,
      title: humanize(concept.name),
      context: contextItem.name,
      states: concept.states,
      slices: concept.sliceNames.map((sliceName) => {
        const slice = allContextSlices(contextItem).find((candidate) => candidate.name === sliceName);
        return slice ? toCodegenSliceRef(slice) : {
          id: stableId('slice', `${contextItem.id}/slice/${sliceName}`),
          name: sliceName,
          title: humanize(sliceName)
        };
      })
    }))),
    capabilityImports: (model.capabilityImports ?? []).map((entry) => ({...entry})),
    ...(model.capabilityImports?.some(i => i.name === 'OrganizationManagement') ? {organizationManagement: {context: 'OrganizationManagement'}} : {}),
    ...(model.capabilityImports?.some(i => i.name === 'SystemConfiguration') ? {systemConfiguration: {context: 'SystemConfiguration'}} : {}),
    ...(model.capabilityImports?.some(i => i.name === 'BusinessCalendar') ? {businessCalendar: {context: 'BusinessCalendar'}} : {}),
    ...(modelIntegration ? {modelIntegration} : {}),
    ...(agentAssistance ? {agentAssistance} : {}),
    ...reportingContract(model),
    ...documentGenerationContract(model),
    ...archivingContract(model),
    ...schedulingContract(model),
    ...(model.capabilityImports?.some(imported => imported.name === 'Numbering') ? {numbering: {context: 'Numbering'}} : {}),
    ...(model.capabilityImports?.some(imported => imported.name === 'OperationAudit')
      ? {operationAudit: {context: 'OperationAudit', readModel: 'OperationAuditCatalog'}} : {}),
    transitions: buildTransitions(model),
    actors: [...actorRecords.values()],
    slices,
    externalSystems: model.contexts.flatMap((contextItem) => contextItem.externalSystems.map((external) => ({
      id: stableId('external', external.id),
      name: external.name,
      title: humanize(external.name),
      context: contextItem.name,
      ...(external.kind ? { kind: external.kind } : {}),
      ...(external.protocol ? { protocol: external.protocol } : {}),
      ...(external.endpoint ? { endpoint: external.endpoint } : {}),
      capabilities: external.capabilities.map((capability) => ({
        type: capability.type,
        name: capability.name,
        title: humanize(capability.name)
      }))
    }))),
    ...(model.capabilityExtensions.length
      ? {
          capabilityExtensions: model.capabilityExtensions.map((extension) => ({
            target: extension.target,
            ...(extension.domain ? { domain: extension.domain } : {}),
            ...(extension.context ? { context: extension.context } : {}),
            providers: extension.providers.map(toCodegenCapabilityProvider),
            actors: extension.actors
          }))
        }
      : {})
  };
  bindEventReferences(exported, lineage);
  bindTypeReferences(exported);
  const declarations = new Map<string, SequenceDeclaration>();
  for (const element of elementsById.values()) {
    const sequence = element.sequencing;
    if (!sequence) continue;
    const id = stableId(element.kind, element.id);
    declarations.set(id, sequence.mode === 'SERIAL' ? {mode: 'SERIAL'} : {
      mode: 'KEYED',
      bindings: sequence.bindings.map(b => ({
        eventId: stableId('event', b.eventId), context: b.context, event: b.event, path: [b.field], type: b.type
      }))
    });
  }
  compileSequencing(exported, declarations);
  return exported;
};

function bindEventReferences(model: CodegenModel, lineage: ReturnType<typeof analyzeFieldLineage>): void {
  const definitions = new Map(model.slices.flatMap(s => s.events.map(event => [event.id, event] as const)));
  const fields = new Map<string, CodegenField>();
  const elements = [
    ...model.slices.flatMap(s => [...s.commands, ...s.events, ...s.readmodels, ...s.processors, ...s.screens]),
    ...model.contexts.flatMap(c => c.standaloneElements ?? [])
  ];
  for (const element of elements) {
    for (const dependency of element.dependencies) {
      const event = definitions.get(dependency.id);
      if (event) {
        dependency.context = event.modelContext;
        dependency.name = event.name;
      }
    }
    for (const field of element.fields) fields.set(`${element.id}/field/${field.name}`, field);
    for (const field of element.resultFields ?? []) fields.set(`${element.id}/result/${field.name}`, field);
  }
  for (const field of lineage.fields) {
    if (!field.eventSources?.length) continue;
    const source = fields.get(`${stableId(field.kind, field.elementId)}/${field.section}/${field.name}`)?.source;
    if (source) source.eventRefs = field.eventSources.map(({eventId, ...ref}) => ({...ref, id: stableId('event', eventId)}));
  }
}

function bindTypeReferences(model: CodegenModel): void {
  const refs = new Map<string, CodegenTypeRef>();
  for (const {context, name, id, kind} of model.valueTypes) {
    refs.set(`${context}.${name}`, {context, name, id, kind: kind === 'enum' ? 'ENUM' : 'VALUE_TYPE'});
  }
  const states = new Map<string, CodegenTypeRef>();
  for (const {context, name, id, states: values} of model.concepts) {
    if (values.length) states.set(`${context}.${name}.State`, {context, name, id, kind: 'CONCEPT_STATE'});
  }
  const resolve = (context: string, type: string) => states.get(`${context}.${type}`)
    ?? refs.get(type.includes('.') ? type : `${context}.${type}`);
  const bind = (context: string, fields: CodegenField[]) => {
    for (const field of fields) {
      const ref = resolve(context, field.type);
      if (ref) field.typeRef = ref;
    }
  };
  for (const type of model.valueTypes) {
    const parent = type.kind === 'scalar' && resolve(type.context, type.baseType);
    if (parent) type.baseTypeRef = parent;
    bind(type.context, type.fields);
  }
  for (const aggregate of model.aggregates) bind(aggregate.context, aggregate.fields);
  for (const slice of model.slices) {
    for (const element of [...slice.commands, ...slice.events, ...slice.readmodels, ...slice.screens, ...slice.processors]) {
      bind(element.modelContext, element.fields);
      bind(element.modelContext, element.resultFields ?? []);
    }
  }
}

const capabilityProvidersByReadModelReference = (model: EmModel): Map<string, CodegenCapabilityProvider[]> => {
  const providers = new Map<string, CodegenCapabilityProvider[]>();
  const readModelContexts = new Map<string, Set<string>>();

  for (const contextItem of model.contexts) {
    for (const slice of allContextSlices(contextItem)) {
      for (const element of slice.elements) {
        if (element.kind !== 'readmodel') continue;
        appendReadModelContext(readModelContexts, element.name, contextItem.name);
      }
    }
    for (const element of contextItem.looseElements) {
      if (element.kind !== 'readmodel') continue;
      appendReadModelContext(readModelContexts, element.name, contextItem.name);
    }
  }

  for (const extension of model.capabilityExtensions) {
    for (const provider of extension.providers) {
      if (!provider.source) continue;
      const source = provider.source;
      const providerModel = toCodegenCapabilityProvider(provider);
      const parts = source.split('.');
      const readModelName = parts[parts.length - 1];
      if (!readModelName) continue;

      if (parts.length > 1) {
        appendProvider(providers, source, providerModel);
        continue;
      }

      const scopedContext = extension.context;
      if (scopedContext) {
        appendProvider(providers, `${scopedContext}.${readModelName}`, providerModel);
        continue;
      }

      const contextNames = readModelContexts.get(readModelName) ?? new Set<string>();
      if (contextNames.size === 1) {
        appendProvider(providers, `${[...contextNames][0]}.${readModelName}`, providerModel);
        continue;
      }

      appendProvider(providers, readModelName, providerModel);
    }
  }

  return providers;
};

const appendReadModelContext = (
  readModelContexts: Map<string, Set<string>>,
  readModelName: string,
  contextName: string
): void => {
  const contexts = readModelContexts.get(readModelName) ?? new Set<string>();
  contexts.add(contextName);
  readModelContexts.set(readModelName, contexts);
};

const appendProvider = (
  providers: Map<string, CodegenCapabilityProvider[]>,
  source: string,
  provider: CodegenCapabilityProvider
): void => {
  const current = providers.get(source) ?? [];
  current.push(provider);
  providers.set(source, current);
};

const toCodegenCapabilityProvider = (provider: EmCapabilityProvider): CodegenCapabilityProvider => ({
  capability: provider.capability,
  kind: provider.kind,
  ...(provider.source ? { source: provider.source } : {}),
  mappings: provider.mappings
});

const toFrontendApplicationContexts = (
  application: EmModel['frontendApplications'][number],
  contextByName: Map<string, EmModel['contexts'][number]>
): CodegenFrontendApplicationContext[] => {
  const contexts = new Map<string, CodegenFrontendApplicationContext>();

  for (const include of application.includes) {
    const contextItem = contextByName.get(include.context);
    const contextKey = `${include.context}:${include.backend ?? ''}`;
    const current = contexts.get(contextKey) ?? {
      id: stableId('context', contextItem?.id ?? include.context),
      name: include.context,
      title: humanize(include.context),
      ...(include.backend ? { backend: include.backend } : {})
    };

    if (include.slice) {
      const slice = contextItem ? allContextSlices(contextItem).find((candidate) => candidate.name === include.slice) : undefined;
      current.slices = [
        ...(current.slices ?? []),
        slice ? toCodegenSliceRef(slice) : {
          id: stableId('slice', `${contextItem?.id ?? include.context}/slice/${include.slice}`),
          name: include.slice,
          title: humanize(include.slice)
        }
      ];
    }

    contexts.set(contextKey, current);
  }

  return [...contexts.values()].map((contextItem) => ({
    ...contextItem,
    ...(contextItem.slices
      ? { slices: [...new Map(contextItem.slices.map((slice) => [slice.name, slice])).values()] }
      : {})
  }));
};

const buildTransitions = (model: EmModel): CodegenTransition[] => {
  const eventToSlice = new Map<string, EmSlice>();
  const elementsById = new Map<string, EmElement>();
  const contextBySliceId = new Map<string, string>();
  const ownersBySliceId = new Map<string, CodegenTransitionOwner[]>();

  for (const contextItem of model.contexts) {
    const contextSlices = allContextSlices(contextItem);

    for (const aggregate of contextItem.aggregates) {
      const owner: CodegenTransitionOwner = {
        id: stableId('aggregate', aggregate.id),
        type: 'aggregate',
        name: aggregate.name,
        title: humanize(aggregate.name)
      };
      for (const slice of aggregate.slices) {
        ownersBySliceId.set(slice.id, [...(ownersBySliceId.get(slice.id) ?? []), owner]);
      }
    }

    for (const concept of contextItem.concepts) {
      const owner: CodegenTransitionOwner = {
        id: stableId('concept', concept.id),
        type: 'concept',
        name: concept.name,
        title: humanize(concept.name)
      };
      for (const sliceId of concept.sliceIds) {
        ownersBySliceId.set(sliceId, [...(ownersBySliceId.get(sliceId) ?? []), owner]);
      }
    }

    for (const slice of contextSlices) {
      contextBySliceId.set(slice.id, contextItem.name);
      for (const element of slice.elements) {
        elementsById.set(element.id, element);
        if (element.kind === 'event') eventToSlice.set(element.id, slice);
      }
    }
  }

  const reactsToBySliceId = new Map<string, EmElement[]>();
  for (const edge of model.edges) {
    if (edge.label !== 'reactsTo') continue;
    const source = elementsById.get(edge.source);
    const target = elementsById.get(edge.target);
    if (!source || source.kind !== 'event' || !target?.sliceId) continue;
    const existing = reactsToBySliceId.get(target.sliceId) ?? [];
    if (!existing.some((element) => element.id === source.id)) existing.push(source);
    reactsToBySliceId.set(target.sliceId, existing);
  }

  const transitions: CodegenTransition[] = [];
  for (const contextItem of model.contexts) {
    for (const slice of allContextSlices(contextItem)) {
      const owners = ownersBySliceId.get(slice.id) ?? [];
      if (owners.length === 0) continue;

      const command = slice.elements.find((element) => element.kind === 'command');
      if (!slice.resultingState && !command) continue;
      const event = slice.elements.find((element) => element.kind === 'event');
      const triggers = (reactsToBySliceId.get(slice.id) ?? []).filter(trigger =>
        slice.resultingState || model.edges.some(edge => edge.label === 'reactsTo'
          && edge.source === trigger.id && edge.target === command?.id));
      const trigger = triggers[0];

      for (const owner of owners) {
        // A state-preserving reaction is also used for event responses. Only
        // derive a guard when every same-owner trigger has an explicit state;
        // never invent a state for a secondary outcome or partially restrict it.
        if (!slice.resultingState && triggers.some((item) => {
          const source = eventToSlice.get(item.id);
          const sameOwner = (ownersBySliceId.get(source?.id ?? '') ?? []).some(candidate => candidate.id === owner.id);
          return sameOwner && (!source?.resultingState || source.elements.find(element => element.kind === 'event')?.id !== item.id);
        })) continue;
        const inferredSources = triggers.map(item => inferTransitionFromState(owner, item, eventToSlice, ownersBySliceId));
        // Alternative reactions must all constrain this owner before a shared
        // command guard is safe. An external concept's event is not its state.
        const fromStates = slice.startsLifecycle || inferredSources.some(source => !('from' in source))
          ? [] : [...new Set(inferredSources.flatMap(source => 'from' in source ? [source.from] : []))];
        if (!slice.resultingState && (!command || fromStates.length === 0)) continue;
        transitions.push({
          id: stableId('transition', `${owner.id}/${slice.id}`),
          context: contextBySliceId.get(slice.id) ?? contextItem.name,
          owner,
          slice: toCodegenSliceRef(slice),
          ...(command ? { command: toCodegenTransitionElement(command) } : {}),
          ...(event && slice.resultingState ? { event: toCodegenTransitionElement(event) } : {}),
          ...(trigger ? { trigger: toCodegenTransitionElement(trigger) } : {}),
          ...(triggers.length > 1 ? {triggers: triggers.map(toCodegenTransitionElement)} : {}),
          ...(fromStates.length ? {from: fromStates[0]} : {}),
          ...(fromStates.length > 1 ? {fromStates} : {}),
          ...(slice.resultingState ? {to: slice.resultingState} : {}),
          startsLifecycle: Boolean(slice.startsLifecycle)
        });
      }
    }
  }

  return transitions;
};

const inferTransitionFromState = (
  owner: CodegenTransitionOwner,
  trigger: EmElement | undefined,
  eventToSlice: Map<string, EmSlice>,
  ownersBySliceId: Map<string, CodegenTransitionOwner[]>
): { from: string } | {} => {
  if (!trigger) return {};
  const sourceSlice = eventToSlice.get(trigger.id);
  if (!sourceSlice?.resultingState) return {};
  const sourceOwners = ownersBySliceId.get(sourceSlice.id) ?? [];
  const sameOwner = sourceOwners.some((candidate) => candidate.id === owner.id && candidate.type === owner.type);
  if (!sameOwner) return {};

  // Retain the legacy slice-state association for its primary event. Secondary
  // outcomes have no state declaration here; names must never determine guards.
  const stateChangeEvent = sourceSlice.elements.find((element) => element.kind === 'event');
  if (stateChangeEvent?.id !== trigger.id) {
    throw new Error(`Slice ${sourceSlice.name}: event ${trigger.name} has no explicit state association for ${owner.name}. Cannot derive a lifecycle guard from reactsTo without guessing. Model this outcome in a separate state-bearing slice before exporting.`);
  }
  return { from: sourceSlice.resultingState };
};

const toCodegenTransitionElement = (element: EmElement): { id: string; name: string; title: string } => ({
  id: stableId(element.kind, element.id),
  name: element.name,
  title: humanize(element.name)
});

const toCodegenSlice = (
  slice: EmSlice,
  aggregate: CodegenAggregateRef | undefined,
  context: string,
  index: number,
  dependenciesByElementId: Map<string, CodegenDependency[]>,
  elementsByReference: Map<string, EmElement>,
  readmodelsByReference: Map<string, EmElement>,
  capabilityProvidersByReadModel: Map<string, CodegenCapabilityProvider[]>,
  concepts: string[] = [],
  defaultAccessPolicy?: string,
  aiPort?: AiPortBinding
): CodegenSlice => {
  const commands = slice.elements.filter((element) => element.kind === 'command');
  const events = slice.elements.filter((element) => element.kind === 'event');
  const screens = slice.elements.filter((element) => element.kind === 'screen');
  const readmodels = slice.elements.filter((element) => element.kind === 'readmodel');
  const processors = slice.elements.filter((element) => element.kind === 'automation');
  const specifications = slice.elements.filter((element) => element.kind === 'gwt');
  const actors = slice.elements
    .filter((element) => element.kind === 'actor')
    .map((element) => ({
      id: stableId('actor', `context/${context}/actor/${element.name}`),
      name: element.name,
      title: humanize(element.name)
    }));

  return {
    id: stableId('slice', slice.id),
    index,
    ...(slice.startsLifecycle ? {startsLifecycle: true} : {}),
    name: slice.name,
    title: humanize(slice.name),
    chapter: context,
    context,
    ...(aggregate ? { aggregate } : {}),
    tags: slice.tags,
    ...(slice.port ? { port: true } : {}),
    ...(aiPort ? { aiPort } : {}),
    concepts,
    commands: commands.map((element, commandIndex) =>
      toCodegenElement(
        element,
        'COMMAND',
        aggregate,
        context,
        slice.name,
        dependenciesByElementId,
        slice.startsLifecycle && commandIndex === 0,
        screens[0]?.ui,
        slice.port
      )
    ),
    events: events.map((element) => toCodegenElement(element, 'EVENT', aggregate, context, slice.name, dependenciesByElementId)),
    readmodels: readmodels.map((element) =>
      toCodegenElement(
        element,
        'READMODEL',
        aggregate,
        context,
        slice.name,
        dependenciesByElementId,
        false,
        undefined,
        false,
        readmodelsByReference,
        capabilityProvidersByReadModel,
        defaultAccessPolicy
      )
    ),
    screens: screens.map((element) => toCodegenElement(element, 'SCREEN', aggregate, context, slice.name, dependenciesByElementId)),
    processors: processors.map((element) => toCodegenElement(element, 'PROCESSOR', aggregate, context, slice.name, dependenciesByElementId)),
    specifications: specifications.map((element) => toCodegenSpecification(element, context, slice.name, elementsByReference)),
    actors,
    hotspots: slice.hotspots,
    ...(slice.resultingState ? { stateChange: toCodegenStateChange(slice, events) } : {})
  };
};

const toCodegenElement = (
  element: EmElement,
  type: CodegenElementType,
  aggregate: CodegenAggregateRef | undefined,
  context: string,
  sliceName: string,
  dependenciesByElementId: Map<string, CodegenDependency[]>,
  startsLifecycle = false,
  ui?: CodegenUi,
  port = false,
  readmodelsByReference: Map<string, EmElement> = new Map(),
  capabilityProvidersByReadModel: Map<string, CodegenCapabilityProvider[]> = new Map(),
  defaultAccessPolicy?: string
): CodegenElement => ({
  id: stableId(element.kind, element.id),
  name: element.name,
  title: humanize(element.name),
  type,
  modelContext: context,
  slice: humanize(sliceName),
  ...(aggregate ? { aggregate } : {}),
  fields: element.fields.map((field) => toCodegenField(field, syncFieldSourceFor(element, field, readmodelsByReference))),
  ...(type === 'COMMAND' && element.resultFields && element.resultFields.length > 0
    ? { resultFields: element.resultFields.map((field) => toCodegenField(field)) }
    : {}),
  ...(type === 'COMMAND' && element.clientEffect ? { clientEffect: toCodegenClientEffect(element.clientEffect) } : {}),
  dependencies: dependenciesByElementId.get(element.id) ?? [],
  ...(startsLifecycle ? { startsLifecycle } : {}),
  ...(type === 'COMMAND' && port ? { port: true } : {}),
  ...(type === 'READMODEL' && element.listElement ? { listElement: true } : {}),
  ...(type === 'READMODEL' && element.todo ? { todo: true } : {}),
  ...(type === 'READMODEL' && element.sync ? { sync: true } : {}),
  ...(type === 'READMODEL' && element.syncSource ? { syncSource: element.syncSource } : {}),
  ...(type === 'READMODEL' && element.syncFilters?.length ? { syncFilters: element.syncFilters } : {}),
  ...(type === 'READMODEL' && element.accessBindings ? { accessBindings: element.accessBindings } : {}),
  ...(type === 'READMODEL' && element.queryGrants ? { queryGrants: element.queryGrants } : {}),
  ...(type === 'READMODEL' && element.accessRules ? { accessRules: element.accessRules } : {}),
  ...(type === 'READMODEL' && (element.accessPolicy ?? defaultAccessPolicy)
    ? {
        accessPolicy: element.accessPolicy ?? defaultAccessPolicy,
        ...(!element.accessPolicy && defaultAccessPolicy ? { accessPolicyInherited: true } : {})
      }
    : {}),
  ...(type === 'READMODEL' && element.eligibility?.length ? { eligibility: element.eligibility } : {}),
  ...(element.metadata && Object.keys(element.metadata).length > 0 ? { metadata: element.metadata } : {}),
  ...(ui ?? element.ui ? { ui: ui ?? element.ui } : {}),
  ...(type === 'READMODEL' && element.dictionaryProvider ? { dictionaryProvider: toCodegenDictionaryProvider(element.dictionaryProvider) } : {}),
  ...(type === 'READMODEL' && element.exportable ? { exportable: toCodegenExportable(element.exportable) } : {}),
  ...(type === 'COMMAND' && element.importable ? { importable: toCodegenImportable(element.importable) } : {}),
  ...(type === 'EVENT' && element.notifiable ? { notifiable: toCodegenNotifiable(element.notifiable) } : {}),
  ...(type === 'READMODEL' && capabilityProvidersForReadModel(element, context, capabilityProvidersByReadModel).length
    ? { capabilityProviders: capabilityProvidersForReadModel(element, context, capabilityProvidersByReadModel) }
    : {})
});

const toCodegenExportable = (exportable: NonNullable<EmElement['exportable']>): CodegenExportable => ({
  ...(exportable.capability ? { capability: exportable.capability } : {})
});

const toCodegenImportable = (importable: NonNullable<EmElement['importable']>): CodegenImportable => ({
  ...(importable.capability ? { capability: importable.capability } : {})
});

const toCodegenNotifiable = (notifiable: NonNullable<EmElement['notifiable']>): CodegenNotifiable => ({
  ...(notifiable.capability ? { capability: notifiable.capability } : {})
});

const capabilityProvidersForReadModel = (
  element: EmElement,
  context: string,
  providersByReadModel: Map<string, CodegenCapabilityProvider[]>
): CodegenCapabilityProvider[] => {
  const seen = new Set<string>();
  const providers = [
    ...(providersByReadModel.get(`${context}.${element.name}`) ?? []),
    ...(providersByReadModel.get(element.name) ?? [])
  ];
  return providers.filter((provider) => {
    const key = `${provider.capability}:${provider.kind}:${provider.source ?? ''}:${JSON.stringify(provider.mappings)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const toCodegenSliceRef = (slice: EmSlice): { id: string; name: string; title: string } => ({
  id: stableId('slice', slice.id),
  name: slice.name,
  title: humanize(slice.name)
});

const toCodegenClientEffect = (clientEffect: NonNullable<EmElement['clientEffect']>): CodegenClientEffect => ({
  type: clientEffect.type,
  ...(Object.keys(clientEffect.options).length > 0 ? { options: clientEffect.options } : {})
});

const toCodegenStateChange = (slice: EmSlice, events: EmElement[]): CodegenStateChange => {
  const event = events[0];
  return {
    ...(event ? { event: event.name, eventId: stableId(event.kind, event.id) } : {}),
    to: slice.resultingState ?? ''
  };
};

const toCodegenSpecification = (
  element: EmElement,
  context: string,
  sliceName: string,
  elementsByReference: Map<string, EmElement>
): CodegenSpecification => {
  const metadata = element.metadata ?? {};
  const given = Object.entries(metadata)
    .filter(([key]) => /^given\d+$/.test(key))
    .sort(([left], [right]) => Number(left.slice(5)) - Number(right.slice(5)))
    .map(([key, eventName]) => ({
      event: elementsByReference.get(`${element.id}:event:${eventName}`),
      examples: givenSpecExamples(metadata, Number(key.slice(5)))
    }))
    .filter((item): item is { event: EmElement; examples: Record<string, string> } => Boolean(item.event))
    .map(({ event, examples: givenExamples }) => toCodegenSpecificationElement(event, 'EVENT', givenExamples));
  const when = metadata.when ? elementsByReference.get(`${element.id}:command:${metadata.when}`) : undefined;
  const then = metadata.then ? elementsByReference.get(`${element.id}:event:${metadata.then}`) : undefined;
  const thenReject = metadata.thenReject;
  const thenError = metadata.thenError;
  const examples = specExamples(metadata);
  const expressions = Object.entries(metadata)
    .filter(([key]) => /^expression\d+$/.test(key))
    .sort(([left], [right]) => Number(left.slice(10)) - Number(right.slice(10)))
    .map(([, expression]) => expression);

  return {
    id: stableId(element.kind, element.id),
    chapter: context,
    sliceName: humanize(sliceName),
    title: humanize(element.name),
    ...(metadata.specification ? { specification: metadata.specification } : {}),
    ...(metadata.rule ? { rule: metadata.rule } : {}),
    expressions,
    validates: coveredSpecificationExpressions({ expressions, metadata }),
    given,
    when: when ? [toCodegenSpecificationElement(when, 'COMMAND', examples)] : [],
    then: then
      ? [toCodegenSpecificationElement(then, 'EVENT', examples)]
      : thenReject
        ? {
            title: 'Rejected',
            id: stableId('spec-reject', element.id),
            description: thenReject,
            outcome: 'REJECT'
          }
        : thenError
          ? {
            title: 'Error',
            id: stableId('spec-error', element.id),
            description: thenError,
            outcome: 'ERROR'
          }
          : {
            title: humanize(element.name),
            id: stableId('spec-reject', element.id),
            description: ''
          }
  };
};

const toCodegenSpecificationElement = (
  element: EmElement,
  type: CodegenSpecificationElement['type'],
  examples: Record<string, string> = {}
): CodegenSpecificationElement => ({
  title: humanize(element.name),
  id: stableId(element.kind, element.id),
  type,
  fields: element.fields.map((field) => ({
    name: field.name,
    ...(examples[field.name] ? { example: examples[field.name] } : {})
  }))
});

const specExamples = (metadata: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(metadata)
      .filter(([key]) => key.startsWith('example:'))
      .map(([key, value]) => [key.slice('example:'.length), value])
  );

const givenSpecExamples = (
  metadata: Record<string, string>,
  givenIndex: number
): Record<string, string> => {
  const prefix = `givenExample:${givenIndex}:`;
  return Object.fromEntries(
    Object.entries(metadata)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value])
  );
};

const toCodegenField = (field: EmField, implicitSource?: CodegenFieldSource): CodegenField => ({
  name: field.name,
  type: field.type,
  ...(field.numbering ? {numbering: field.numbering} : {}),
  ...(field.example ? { example: field.example } : {}),
  ...(field.dictionary ? { dictionary: field.dictionary } : {}),
  cardinality: field.cardinality === 'List' || field.cardinality === 'OptionalList' ? 'Multiple' : 'Single',
  optional: field.cardinality === 'Optional' || field.cardinality === 'OptionalList',
  idAttribute: field.attributes.includes('id'),
  generated: field.attributes.includes('generated'),
  technicalAttribute: field.attributes.includes('technical'),
  query: field.attributes.includes('query'),
  display: field.attributes.includes('display'),
  uploadFile: field.attributes.includes('uploadFile'),
  file: field.attributes.includes('file'),
  portOutput: field.attributes.includes('portOutput'),
  ...(field.mapping ? { source: toCodegenFieldSource(field.mapping) } : implicitSource ? { source: implicitSource } : {})
});

const syncFieldSourceFor = (
  element: EmElement,
  field: EmField,
  readmodelsByReference: Map<string, EmElement>
): CodegenFieldSource | undefined => {
  if (!element.syncSource || field.mapping) return undefined;

  const sourceReadmodel = readmodelsByReference.get(element.syncSource);
  const sourceField = sourceReadmodel?.fields.find((candidate) => candidate.name === field.name);
  if (!sourceField) return undefined;

  return {
    kind: 'direct',
    from: [field.name]
  };
};

const toCodegenFieldSource = (mapping: NonNullable<EmField['mapping']>): CodegenFieldSource => ({
  kind: mapping.kind === 'derived' ? 'derived' : 'direct',
  from: mapping.sources,
  ...(mapping.calculation ? { calculation: mapping.calculation } : {}),
  ...(mapping.rule ? { rule: mapping.rule } : {}),
  ...(mapping.lookup ? { lookup: mapping.lookup } : {})
});

const toCodegenDictionaryProvider = (provider: EmDictionaryProvider): CodegenDictionaryProvider => ({
  name: provider.name,
  ...(provider.code ? { code: provider.code } : {}),
  ...(provider.value ? { value: provider.value } : {}),
  ...(provider.label ? { label: provider.label } : {}),
  ...(provider.active ? { active: provider.active } : {}),
  ...(provider.state ? { state: provider.state } : {}),
  ...(provider.order ? { order: provider.order } : {})
});

const buildDependencies = (model: EmModel, elementsById: Map<string, EmElement>, elementsByReference: Map<string, EmElement>): Map<string, CodegenDependency[]> => {
  const dependenciesByElementId = new Map<string, CodegenDependency[]>();
  for (const edge of model.edges) {
    const source = elementsById.get(edge.source);
    const target = elementsById.get(edge.target);
    if (!source || !target) continue;
    if (source.kind === 'gwt' || target.kind === 'gwt') continue;

    pushDependency(dependenciesByElementId, source.id, {
      id: stableId(target.kind, target.id),
      direction: 'OUTBOUND',
      title: humanize(target.name),
      elementType: toElementType(target.kind)
    });
    pushDependency(dependenciesByElementId, target.id, {
      id: stableId(source.kind, source.id),
      direction: 'INBOUND',
      title: humanize(source.name),
      elementType: toElementType(source.kind)
    });
  }

  for (const element of elementsById.values()) {
    if (element.kind !== 'gwt') continue;
    const metadata = element.metadata ?? {};
    if (!metadata.when || !metadata.then) continue;
    const command = elementsByReference.get(`${element.id}:command:${metadata.when}`);
    const event = elementsByReference.get(`${element.id}:event:${metadata.then}`);
    if (!command || !event) continue;
    pushDependency(dependenciesByElementId, command.id, {
      id: stableId(event.kind, event.id),
      direction: 'OUTBOUND',
      title: humanize(event.name),
      elementType: toElementType(event.kind)
    });
    pushDependency(dependenciesByElementId, event.id, {
      id: stableId(command.kind, command.id),
      direction: 'INBOUND',
      title: humanize(command.name),
      elementType: toElementType(command.kind)
    });
  }

  return dependenciesByElementId;
};

const pushDependency = (
  dependenciesByElementId: Map<string, CodegenDependency[]>,
  elementId: string,
  dependency: CodegenDependency
): void => {
  const dependencies = dependenciesByElementId.get(elementId) ?? [];
  if (!dependencies.some((item) => item.id === dependency.id && item.direction === dependency.direction)) {
    dependencies.push(dependency);
  }
  dependenciesByElementId.set(elementId, dependencies);
};

const toCodegenAggregateRef = (aggregate: { id: string; name: string }): CodegenAggregateRef => ({
  id: stableId('aggregate', aggregate.id),
  name: aggregate.name,
  title: humanize(aggregate.name)
});

const toElementType = (kind: EmElement['kind']): string => {
  switch (kind) {
    case 'command':
      return 'COMMAND';
    case 'event':
      return 'EVENT';
    case 'screen':
      return 'SCREEN';
    case 'readmodel':
      return 'READMODEL';
    case 'automation':
      return 'PROCESSOR';
    case 'gwt':
      return 'SPECIFICATION';
    default:
      return kind.toUpperCase();
  }
};

export const stableId = (prefix: string, value: string): string => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
};


function validateNumbering(model: EmModel) {
  const imports = model.capabilityImports?.filter(item => item.name === 'Numbering') ?? [];
  for (const context of model.contexts) for (const slice of allContextSlices(context)) for (const element of slice.elements) {
    for (const field of element.fields) {
      if (!field.numbering) continue;
      if (element.kind !== 'command' || field.type !== 'String' || field.cardinality !== 'Single'
        || !field.attributes.includes('generated') || field.attributes.includes('id') || field.mapping) {
        throw new Error(`Numbering ${element.name}.${field.name} requires a scalar generated String command field, without id or source mapping.`);
      }
      if (!imports.some(item => item.alias === field.numbering!.capability || item.name === field.numbering!.capability)) {
        throw new Error(`Numbering capability ${field.numbering.capability} is not imported.`);
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(field.numbering.rule)) throw new Error('Numbering rule must be a stable code (1-100 letters, digits, dots, dashes or underscores).');
      const ids = element.fields.filter(item => item.attributes.includes('id'));
      if (!ids.length || ids.some(item => item.cardinality !== 'Single')) throw new Error(`Numbered command ${element.name} requires scalar object identifiers for idempotent allocation.`);
    }
  }
}

function schedulingContract(model: EmModel): Pick<CodegenModel, 'scheduling'> {
  const imports = model.capabilityImports?.filter(i => i.name === 'Scheduling') ?? [];
  const extensions = model.capabilityExtensions.filter(e => imports.some(i => e.target === i.name || e.target === i.alias));
  if (!imports.length) return {};
  const targets: NonNullable<CodegenModel['scheduling']>['targets'] = [];
  for (const extension of extensions) for (const provider of extension.providers) {
    if (provider.kind !== 'scheduledCommand' || !provider.source) throw new Error('Scheduling supports provider scheduledCommand from Context.Command only.');
    const matches = model.contexts.flatMap(c => allContextSlices(c).flatMap(s => s.elements.filter(e => e.kind === 'command' && `${c.name}.${e.name}` === provider.source).map(command => ({context:c.name, command}))));
    if (matches.length !== 1) throw new Error(`Scheduling target ${provider.source} must resolve to one modeled command.`);
    const {context, command} = matches[0];
    if (context === 'Scheduling') throw new Error('Scheduling cannot target its own management commands.');
    const mappings = provider.mappings;
    const occurrenceField = mappings.occurrenceId;
    const scheduledAtField = mappings.scheduledAt;
    if (Object.keys(mappings).some(role => !['occurrenceId','scheduledAt'].includes(role))) throw new Error('Scheduling supports unique occurrenceId and scheduledAt mappings.');
    const occurrence = command.fields.find(f => f.name === occurrenceField);
    if (!occurrence || occurrence.type !== 'UUID' || occurrence.cardinality !== 'Single') throw new Error('Scheduling occurrenceId must map to a required UUID command field.');
    const time = command.fields.find(f => f.name === scheduledAtField);
    if (scheduledAtField && (!time || time.type !== 'DateTime' || time.cardinality !== 'Single')) throw new Error('Scheduling scheduledAt must map to a required DateTime command field.');
    if (targets.some(t=>t.key===provider.source)) throw new Error(`Duplicate scheduling target ${provider.source}.`);
    targets.push({key:provider.source,context,command:command.name,occurrenceField:occurrence.name,...(scheduledAtField ? {scheduledAtField} : {})});
  }
  return {scheduling:{context:'Scheduling',targets}};
}

function archivingContract(model: EmModel): Pick<CodegenModel, 'archiving'> {
  if (!model.capabilityImports?.some(imported => imported.name === 'Archiving')) return {};
  if (model.capabilityImports?.some(imported => imported.name === 'TenantManagement')) {
    throw new Error('Archiving does not support tenancy yet; refusing export to prevent cross-tenant archive collisions.');
  }
  return {archiving: {context: 'Archiving'}};
}

function documentGenerationContract(model: EmModel): Pick<CodegenModel, 'documentGeneration'> {
  if (!model.capabilityImports?.some(imported => imported.name === 'DocumentGeneration')) return {};
  if (model.capabilityImports?.some(imported => imported.name === 'TenantManagement')) {
    throw new Error('Document generation does not support tenancy yet; tenant-scoped snapshots and downloads require an explicit isolation contract.');
  }
  return {documentGeneration: {context: 'DocumentGeneration'}};
}

function reportingContract(model: EmModel): Pick<CodegenModel, 'reporting'> {
  if (!model.capabilityImports?.some(i => i.name === 'Reporting')) return {};
  if (model.capabilityImports?.some(i => i.name === 'TenantManagement')) throw new Error('Reporting does not support tenancy yet; explicit tenant-scoped execution and artifact isolation are required.');
  return {reporting: {context: 'Reporting'}};
}
