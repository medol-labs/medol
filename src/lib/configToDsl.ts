import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { quote, toDslId } from './name';

interface ConfigField {
  numbering?: { capability: string; rule: string };
  name?: string;
  type?: string;
  example?: string;
  dictionary?: string;
  cardinality?: string;
  optional?: boolean;
  idAttribute?: boolean;
  generated?: boolean;
  technicalAttribute?: boolean;
  query?: boolean;
  display?: boolean;
  uploadFile?: boolean;
  file?: boolean;
  portOutput?: boolean;
  derived?: boolean;
  mappings?: Array<string | ConfigFieldMapping>;
}

interface ConfigFieldMapping {
  calculation?: import('./model').EventCalculation;
  type?: 'DIRECT' | 'DERIVED';
  from?: string[];
  rule?: string;
  lookup?: ConfigDerivedLookup;
}

interface ConfigDerivedLookup {
  key?: string;
  keys?: string[];
  sourceEvent?: string;
  sourceField?: string;
  targetField?: string;
  cacheProjection?: string;
  cacheStrategy?: string;
  missingValuePolicy?: string;
}

interface ConfigElement {
  title?: string;
  aggregate?: string;
  createsAggregate?: boolean;
  port?: boolean;
  listElement?: boolean;
  todo?: boolean;
  sync?: boolean;
  syncSource?: string;
  syncFilters?: ConfigSyncFilter[];
  queryGrants?: import('./model').EmQueryGrant[];
  accessPolicy?: string;
  accessBindings?: Record<string, string>;
  accessRules?: import('./model').EmAccessScopeRule[];
  eligibility?: ConfigEligibility[];
  metadata?: Record<string, string>;
  fields?: ConfigField[];
  resultFields?: ConfigField[];
  dependencies?: Array<{ type?: string; title?: string; elementType?: string; context?: string; name?: string }>;
  ui?: ConfigUi;
  dictionaryProvider?: ConfigDictionaryProvider;
  exportable?: ConfigExportable;
  importable?: ConfigImportable;
}

interface ConfigExportable {
  capability?: string;
}

interface ConfigImportable {
  capability?: string;
}

interface ConfigEligibility {
  profile?: string;
  operator?: 'AND';
  conditions?: ConfigEligibilityCondition[];
}

interface ConfigEligibilityCondition {
  left?: string;
  operator?: '>' | '<' | '>=' | '<=' | '==' | '!=';
  right?: string | number | boolean | null;
}

interface ConfigSyncFilter {
  target: string;
  source: string;
}

interface ConfigDictionaryProvider {
  name?: string;
  code?: string;
  value?: string;
  label?: string;
  active?: string;
  state?: string;
  order?: string;
}

interface ConfigUi {
  type?: string;
}

interface ConfigStateChange {
  to?: string;
}

interface ConfigSpecificationElement {
  title?: string;
  fields?: Array<{ name?: string; example?: string }>;
}

interface ConfigSpecificationError {
  title?: string;
  description?: string;
  type?: 'SPEC_ERROR';
  outcome?: 'REJECT' | 'ERROR';
}

interface ConfigSpecification {
  title?: string;
  specification?: string;
  rule?: string;
  expressions?: string[];
  given?: ConfigSpecificationElement[];
  when?: ConfigSpecificationElement[];
  then?: ConfigSpecificationElement[] | ConfigSpecificationError;
}

interface ConfigSlice {
  actors?: Array<{name: string}>;
  title?: string;
  context?: string;
  commands?: ConfigElement[];
  events?: ConfigElement[];
  screens?: ConfigElement[];
  readmodels?: ConfigElement[];
  processors?: ConfigElement[];
  specifications?: ConfigSpecification[];
  stateChange?: ConfigStateChange;
  aggregates?: Array<{ name?: string; title?: string }>;
  tags?: Array<{ name?: string; expression?: string }>;
  port?: boolean;
  concepts?: string[];
}

interface ConfigAggregate {
  name?: string;
  title?: string;
  states?: string[];
}

type ConfigValueTypeConstraint =
  | { kind: 'format'; format: string }
  | { kind: 'length'; min: number; max: number }
  | { kind: 'range'; min: number; max: number }
  | { kind: 'matches'; pattern: string }
  | { kind: 'oneOf'; values: Array<string | number | boolean | null> };

interface ConfigValueType {
  name?: string;
  context?: string;
  kind?: 'scalar' | 'enum' | 'object';
  baseType?: string;
  constraints?: ConfigValueTypeConstraint[];
  values?: string[];
  fields?: ConfigField[];
}

interface ConfigRoot {
  organizationManagement?: unknown;
  agentAssistance?: unknown;
  reporting?: unknown;
  businessCalendar?: unknown;
  systemConfiguration?: unknown;
  documentGeneration?: unknown;
  archiving?: unknown;
  scheduling?: unknown;
  domain?: string;
  context?: string;
  dataAccess?: { enabled: boolean };
  accessPolicies?: ConfigAccessPolicy[];
  defaultAccessPolicy?: string;
  valueTypes?: ConfigValueType[];
  aggregates?: ConfigAggregate[];
  slices?: ConfigSlice[];
  concepts?: Array<{
    name?: string;
    states?: string[];
    slices?: Array<{ name?: string; title?: string }>;
  }>;
}

interface ConfigAccessPolicy {
  name?: string;
  rules?: ConfigAccessPolicyRule[];
}

type ConfigAccessPolicyRule =
  | { kind?: 'fields'; fields?: string[] }
  | import('./model').EmAccessScopeRule;

export const configToDsl = (config: ConfigRoot): string => {
  if (config.organizationManagement) throw new Error('Legacy config cannot restore organization-management capability imports. Use source.medol.');
  if (config.agentAssistance) throw new Error('Legacy config cannot restore agent-assistance declarations; use source.medol.');
  if (config.reporting) throw new Error('Legacy config cannot restore reporting capability imports. Use source.medol.');
  if (config.businessCalendar) throw new Error('Legacy config cannot restore business-calendar capability imports. Use source.medol.');
  if (config.systemConfiguration) throw new Error('Legacy config cannot restore system-configuration capability imports. Use source.medol.');
  if (config.documentGeneration) throw new Error('Legacy config cannot restore document-generation capability imports. Use source.medol or workspace export.');
  if (config.archiving) throw new Error('Legacy config cannot restore archiving capability imports and deployment bindings. Use the original source.medol or workspace export instead.');
  if (config.scheduling) throw new Error('Legacy config cannot restore scheduling capability imports and deployment bindings. Use the original source.medol or workspace export instead.');
  if (config.slices?.some(slice => slice.commands?.some(command => command.fields?.some(field => field.numbering)))) {
    throw new Error('Legacy config cannot restore numbering capability imports and deployment bindings. Use the original source.medol or workspace export instead.');
  }
  const domainName = config.domain ? toDslId(config.domain, 'Domain') : undefined;
  const contextName = toDslId(config.context || config.slices?.[0]?.context || 'EventModel');
  const grouped = new Map<string, ConfigSlice[]>();
  const directSlices: ConfigSlice[] = [];
  const aggregateStates = new Map<string, string[]>();
  const conceptRecords = new Map<string, NonNullable<ConfigRoot['concepts']>[number]>();

  const addConcept = (name: string | undefined, states: string[] = [], slices: Array<{ name?: string; title?: string }> = []): void => {
    const conceptName = toDslId(name, 'Concept');
    const existing = conceptRecords.get(conceptName);
    conceptRecords.set(conceptName, {
      name: conceptName,
      states: [...new Set([...(existing?.states ?? []), ...states])],
      slices: [
        ...(existing?.slices ?? []),
        ...slices.filter((slice) => {
          const sliceName = toDslId(slice.name || slice.title, 'Slice');
          return !(existing?.slices ?? []).some((existingSlice) => toDslId(existingSlice.name || existingSlice.title, 'Slice') === sliceName);
        })
      ]
    });
  };

  for (const aggregate of config.aggregates ?? []) {
    const aggregateId = toDslId(aggregate.name || aggregate.title, 'Aggregate');
    aggregateStates.set(aggregateId, aggregate.states ?? []);
    addConcept(aggregateId, aggregate.states ?? []);
  }

  for (const slice of config.slices ?? []) {
    const aggregateName =
      slice.aggregates?.[0]?.name ||
      slice.aggregates?.[0]?.title ||
      slice.commands?.[0]?.aggregate;
    if (!aggregateName) {
      directSlices.push(slice);
      continue;
    }
    const aggregateId = toDslId(aggregateName, 'Aggregate');
    grouped.set(aggregateId, [...(grouped.get(aggregateId) ?? []), slice]);
  }
  const concepts = config.concepts?.length ? config.concepts : deriveConcepts(config.slices ?? []);
  for (const concept of concepts) {
    addConcept(concept.name, concept.states ?? [], concept.slices ?? []);
  }
  for (const [conceptName, slices] of grouped) {
    addConcept(conceptName, aggregateStates.get(conceptName) ?? [], slices.map((slice) => ({ title: slice.title })));
  }

  const contextIndent = domainName ? 2 : 0;
  const childIndent = contextIndent + 2;
  const lines: string[] = config.dataAccess?.enabled ? ['import data-access', ''] : [];

  if (domainName) {
    lines.push(`domain ${domainName} {`);
  }
  for (const policy of config.accessPolicies ?? []) {
    appendAccessPolicy(lines, policy, contextIndent);
  }
  if (config.defaultAccessPolicy) {
    lines.push(`${pad(contextIndent)}default access ${toDslId(config.defaultAccessPolicy, 'AccessPolicy')}`);
  }
  lines.push(`${pad(contextIndent)}context ${contextName} {`);
  for (const valueType of config.valueTypes ?? []) {
    appendValueType(lines, valueType, childIndent);
  }
  for (const slices of grouped.values()) {
    for (const slice of slices) appendSlice(lines, slice, childIndent);
  }
  for (const slice of directSlices) appendSlice(lines, slice, childIndent);
  for (const concept of conceptRecords.values()) {
    lines.push(`${pad(childIndent)}concept ${toDslId(concept.name, 'Concept')} {`);
    for (const state of concept.states ?? []) {
      lines.push(`${pad(childIndent + 2)}state ${toDslId(state, 'State')}`);
    }
    for (const slice of concept.slices ?? []) {
      lines.push(`${pad(childIndent + 2)}slice ${toDslId(slice.name || slice.title, 'Slice')}`);
    }
    lines.push(`${pad(childIndent)}}`);
  }
  lines.push(`${pad(contextIndent)}}`);
  if (domainName) {
    lines.push('}');
  }
  return lines.join('\n');
};

const appendValueType = (lines: string[], valueType: ConfigValueType, indent: number): void => {
  const name = toDslId(valueType.name, 'ValueType');
  if (valueType.kind === 'enum') {
    lines.push(`${pad(indent)}enum ${name} {`);
    for (const value of valueType.values ?? []) lines.push(`${pad(indent + 2)}${toDslId(value, 'Value')}`);
    lines.push(`${pad(indent)}}`);
    return;
  }
  if (valueType.kind === 'object') {
    lines.push(`${pad(indent)}value ${name} {`);
    for (const field of valueType.fields ?? []) lines.push(`${pad(indent + 2)}${formatField(field)}`);
    lines.push(`${pad(indent)}}`);
    return;
  }
  const baseType = toDslId(valueType.baseType, 'String');
  const constraints = valueType.constraints ?? [];
  if (constraints.length === 0) {
    lines.push(`${pad(indent)}type ${name} = ${baseType}`);
    return;
  }

  lines.push(`${pad(indent)}type ${name} = ${baseType} {`);
  for (const constraint of constraints) {
    lines.push(`${pad(indent + 2)}${formatValueTypeConstraint(constraint)}`);
  }
  lines.push(`${pad(indent)}}`);
};

const formatValueTypeConstraint = (constraint: ConfigValueTypeConstraint): string => {
  switch (constraint.kind) {
    case 'format':
      return `format ${constraint.format}`;
    case 'length':
      return `length ${constraint.min}..${constraint.max}`;
    case 'range':
      return `range ${constraint.min}..${constraint.max}`;
    case 'matches':
      return `matches ${quote(constraint.pattern)}`;
    case 'oneOf':
      return `oneOf ${constraint.values.map((value) => typeof value === 'string' ? quote(value) : String(value)).join(', ')}`;
  }
};

const deriveConcepts = (
  slices: ConfigSlice[]
): NonNullable<ConfigRoot['concepts']> => {
  const concepts = new Map<string, Array<{ name?: string; title?: string }>>();
  for (const slice of slices) {
    if (!slice.title) continue;
    for (const concept of slice.concepts ?? []) {
      concepts.set(concept, [...(concepts.get(concept) ?? []), { title: slice.title }]);
    }
  }
  return [...concepts].map(([name, conceptSlices]) => ({ name, states: [], slices: conceptSlices }));
};

const eventReference = (name: string) => name.split('.').map(part => toDslId(part, 'Event')).join('.');

const appendSlice = (lines: string[], slice: ConfigSlice, indent: number): void => {
  const elementIndent = indent + 2;
  lines.push(`${pad(indent)}slice ${toDslId(slice.title, 'Slice')} {`);
  for (const actor of slice.actors ?? []) {
    lines.push(`${pad(elementIndent)}actor ${toDslId(actor.name, 'Actor')}`);
  }
  if ((slice.tags ?? []).length > 0) {
    lines.push(`${pad(elementIndent)}tags {`);
    for (const tag of slice.tags ?? []) {
      const expression = tag.expression ? ` = ${tag.expression}` : '';
      lines.push(`${pad(elementIndent + 2)}${toDslId(tag.name, 'tag')}${expression}`);
    }
    lines.push(`${pad(elementIndent)}}`);
  }
  if (slice.commands?.some((command) => command.createsAggregate)) {
    lines.push(`${pad(elementIndent)}startsLifecycle`);
  }
  if (slice.port || slice.commands?.some((command) => command.port)) {
    lines.push(`${pad(elementIndent)}port`);
  }
  const screen = slice.screens?.[0];
  if (screen?.title) lines.push(...formatUi(screen, elementIndent));

  for (const command of slice.commands ?? []) appendElement(lines, 'command', command, elementIndent);
  for (const event of slice.events ?? []) appendElement(lines, 'event', event, elementIndent);
  if (slice.stateChange?.to) lines.push(`${pad(elementIndent)}state ${toDslId(slice.stateChange.to, 'State')}`);
  for (const readmodel of slice.readmodels ?? []) {
    appendElement(lines, 'readmodel', readmodel, elementIndent, readmodel.dependencies
      ?.filter((dependency) => dependency.elementType === 'EVENT' && dependency.title)
      .map(dependency => {
        const owner = dependency.context && dependency.context !== slice.context ? dependency.context + '.' : '';
        return `subscribe ${owner}${toDslId(dependency.name ?? dependency.title, 'Event')}`;
      }) ?? []);
  }
  for (const processor of slice.processors ?? []) {
    lines.push(`${pad(elementIndent)}automation ${toDslId(processor.title, 'Automation')} {`);
    for (const [key, on] of Object.entries(processor.metadata ?? {})) {
      if (!/^on\d*$/.test(key) || !on) continue;
      const todo = processor.metadata?.[`${key}Kind`] === 'todo';
      lines.push(`${pad(elementIndent + 2)}on ${todo ? 'todo ' + toDslId(on, 'ReadModel') : eventReference(on)}`);
    }
    for (const [key, expression] of Object.entries(processor.metadata ?? {})) {
      if (/^condition\d*$/.test(key) && expression) lines.push(`${pad(elementIndent + 2)}condition ${expression}`);
    }
    if (processor.metadata?.uses) {
      lines.push(`${pad(elementIndent + 2)}uses ${processor.metadata.uses}`);
    }
    if (processor.metadata?.fanOutSource && processor.metadata?.fanOutAlias) {
      lines.push(`${pad(elementIndent + 2)}for each ${processor.metadata.fanOutSource} as ${processor.metadata.fanOutAlias}`);
    }
    if (processor.metadata?.emits) {
      lines.push(`${pad(elementIndent + 2)}emits ${toDslId(processor.metadata.emits, 'Command')}`);
    }
    for (const dependency of processor.dependencies ?? []) {
      if (!processor.metadata?.emits && dependency.elementType === 'COMMAND' && dependency.title) {
        lines.push(`${pad(elementIndent + 2)}emits ${toDslId(dependency.title, 'Command')}`);
      }
    }
    lines.push(`${pad(elementIndent)}}`);
  }
  appendSpecifications(lines, slice.specifications ?? [], elementIndent);
  lines.push(`${pad(indent)}}`);
};

const appendSpecifications = (
  lines: string[],
  specifications: ConfigSpecification[],
  indent: number
): void => {
  const grouped = new Map<string, ConfigSpecification[]>();
  for (const specification of specifications) {
    if (!specification.specification && !specification.rule) {
      appendSpecification(lines, specification, indent);
      continue;
    }
    const name = specification.specification || specification.title || 'Business rule';
    grouped.set(name, [...(grouped.get(name) ?? []), specification]);
  }

  for (const [name, scenarios] of grouped) {
    const definition = scenarios[0];
    lines.push(`${pad(indent)}specification ${quote(name)} {`);
    if (definition.rule?.trim()) {
      appendMultilineRule(lines, definition.rule, indent + 2);
    }
    if ((definition.expressions?.length ?? 0) > 0) {
      lines.push(`${pad(indent + 2)}expression {`);
      for (const expression of definition.expressions ?? []) {
        lines.push(`${pad(indent + 4)}${expression}`);
      }
      lines.push(`${pad(indent + 2)}}`);
    }
    for (const scenario of scenarios) appendScenario(lines, scenario, indent + 2);
    lines.push(`${pad(indent)}}`);
  }
};

const appendMultilineRule = (lines: string[], rule: string, indent: number): void => {
  lines.push(`${pad(indent)}rule """`);
  for (const line of rule.split(/\r?\n/)) lines.push(`${pad(indent + 2)}${line}`);
  lines.push(`${pad(indent)}"""`);
};

const appendScenario = (
  lines: string[],
  specification: ConfigSpecification,
  indent: number
): void => {
  lines.push(`${pad(indent)}scenario ${quote(specification.title || 'Scenario')} {`);
  appendSpecificationBody(lines, specification, indent + 2);
  lines.push(`${pad(indent)}}`);
};

const appendSpecification = (
  lines: string[],
  specification: ConfigSpecification,
  indent: number
): void => {
  lines.push(`${pad(indent)}specification ${quote(specification.title || 'Business rule')} {`);
  appendSpecificationBody(lines, specification, indent + 2);
  lines.push(`${pad(indent)}}`);
};

const appendSpecificationBody = (
  lines: string[],
  specification: ConfigSpecification,
  indent: number
): void => {
  const when = specification.when?.[0];
  const then = Array.isArray(specification.then)
    ? specification.then[0]
    : specification.then?.type === 'SPEC_ERROR'
      ? specification.then
      : undefined;
  if (!when?.title || !then?.title) return;

  for (const given of specification.given ?? []) {
    if (given.title) appendSpecificationGiven(lines, given, indent);
  }
  appendSpecificationWhen(lines, when, indent);
  if (!Array.isArray(specification.then) && specification.then?.type === 'SPEC_ERROR') {
    const keyword = specification.then.outcome === 'ERROR' ? 'error' : 'reject';
    const fallback = keyword === 'error' ? 'Execution failed' : 'Rejected by domain rule';
    lines.push(`${pad(indent)}then ${keyword} ${quote(specification.then.description || specification.then.title || fallback)}`);
  } else {
    lines.push(`${pad(indent)}then ${toDslId(then.title, 'Event')}`);
  }
};

const appendSpecificationGiven = (
  lines: string[],
  given: ConfigSpecificationElement,
  indent: number
): void => {
  const examples = specificationExamples(given);
  const eventName = toDslId(given.title, 'Event');
  if (examples.length === 0) {
    lines.push(`${pad(indent)}given ${eventName}`);
    return;
  }

  lines.push(`${pad(indent)}given ${eventName} {`);
  appendSpecificationAssignments(lines, examples, indent + 2);
  lines.push(`${pad(indent)}}`);
};

const appendSpecificationWhen = (
  lines: string[],
  when: ConfigSpecificationElement,
  indent: number
): void => {
  const examples = specificationExamples(when);
  const commandName = toDslId(when.title, 'Command');
  if (examples.length === 0) {
    lines.push(`${pad(indent)}when ${commandName}`);
    return;
  }

  lines.push(`${pad(indent)}when ${commandName} {`);
  appendSpecificationAssignments(lines, examples, indent + 2);
  lines.push(`${pad(indent)}}`);
};

const specificationExamples = (
  element: ConfigSpecificationElement
): Array<{ name: string; example: string }> => (
  (element.fields ?? []).filter(
    (field): field is { name: string; example: string } => Boolean(field.name && field.example !== undefined)
  )
);

const appendSpecificationAssignments = (
  lines: string[],
  examples: Array<{ name: string; example: string }>,
  indent: number
): void => {
  for (const field of examples) {
    lines.push(`${pad(indent)}${toDslId(field.name, 'field')} = ${quote(field.example)}`);
  }
};

const formatUi = (screen: ConfigElement, indent: number): string[] => {
  const name = toDslId(screen.title, 'Screen');
  const type = screen.ui?.type ? ` ${screen.ui.type}` : '';
  return [`${pad(indent)}ui ${name}${type}`];
};

const pad = (indent: number): string => ' '.repeat(indent);

const appendElement = (lines: string[], kind: 'command' | 'event' | 'readmodel', element: ConfigElement, indent: number, extraLines: string[] = []): void => {
  const pad = ' '.repeat(indent);
  const listMarker = kind === 'readmodel' && element.listElement ? '[]' : '';
  const todoMarker = kind === 'readmodel' && element.todo ? ' todo' : '';
  const syncMarker = kind === 'readmodel' && element.sync ? 'sync ' : '';
  const syncSourceMarker = kind === 'readmodel' && element.syncSource ? ` from ${element.syncSource}` : '';
  const syncFilterMarker = kind === 'readmodel' && element.syncFilters?.length
    ? ` where ${element.syncFilters.map((filter) => `${filter.target} = ${filter.source}`).join(', ')}`
    : '';
  lines.push(`${pad}${syncMarker}${kind}${todoMarker} ${toDslId(element.title, kind)}${listMarker}${syncSourceMarker}${syncFilterMarker} {`);
  if (kind === 'readmodel') {
    for (const grant of element.queryGrants ?? []) {
      lines.push(`${pad}  allow ${grant.actor} ${grant.actions.join(' ')}`);
    }
  }
  if (kind === 'readmodel' && element.dictionaryProvider) {
    appendDictionaryProvider(lines, element.dictionaryProvider, indent + 2);
  }
  if (kind === 'readmodel' && (element.accessPolicy || element.accessBindings || element.accessRules)) {
    const suffix = element.accessPolicy ? ` ${toDslId(element.accessPolicy, 'AccessPolicy')}` : '';
    if (element.accessBindings || element.accessRules) {
      lines.push(`${pad}  access${suffix} {`);
      for (const [field, target] of Object.entries(element.accessBindings ?? {})) lines.push(`${pad}    ${field} = ${target}`);
      for (const rule of element.accessRules ?? []) lines.push(`${pad}    ${renderAccessScope(rule)}`);
      lines.push(`${pad}  }`);
    } else lines.push(`${pad}  access${suffix}`);
  }
  if (kind === 'readmodel' && element.exportable) {
    lines.push(`${pad}  exportable${element.exportable.capability ? ` by ${element.exportable.capability}` : ''}`);
  }
  if (kind === 'command' && element.importable) {
    lines.push(`${pad}  importable${element.importable.capability ? ` by ${element.importable.capability}` : ''}`);
  }
  for (const field of element.fields ?? []) {
    lines.push(`${pad}  ${formatField(field)}`);
  }
  if (kind === 'readmodel' && element.eligibility?.length) {
    appendEligibility(lines, element.eligibility, indent + 2);
  }
  if (kind === 'command' && element.resultFields && element.resultFields.length > 0) {
    lines.push(`${pad}  result {`);
    for (const field of element.resultFields) {
      lines.push(`${pad}    ${formatField(field)}`);
    }
    lines.push(`${pad}  }`);
  }
  for (const extraLine of extraLines) {
    lines.push(`${pad}  ${extraLine}`);
  }
  lines.push(`${pad}}`);
};

const renderAccessScope = (rule: import('./model').EmAccessScopeRule): string =>
  `${rule.field} from ${rule.source}${rule.subjectField ? ` by ${rule.subjectField} = ${rule.subjectSource}` : ''}`;

const appendAccessPolicy = (lines: string[], policy: ConfigAccessPolicy, indent: number): void => {
  const name = toDslId(policy.name, 'AccessPolicy');
  lines.push(`${pad(indent)}access policy ${name} {`);
  for (const rule of policy.rules ?? []) {
    if (rule.kind === 'scope') lines.push(`${pad(indent + 2)}${renderAccessScope(rule)}`);
    if (rule.kind === 'fields') {
      if (!rule.fields?.length) continue;
      lines.push(`${pad(indent + 2)}${rule.fields.join(', ')}`);
    }
  }
  lines.push(`${pad(indent)}}`);
};

const appendEligibility = (lines: string[], eligibility: ConfigEligibility[], indent: number): void => {
  const pad = ' '.repeat(indent);
  for (const item of eligibility) {
    const profile = item.profile ? ` for ${toDslId(item.profile, 'EligibilityProfile')}` : '';
    lines.push(`${pad}eligible${profile} when {`);
    for (const condition of item.conditions ?? []) {
      if (!condition.left || !condition.operator) continue;
      lines.push(`${pad}  ${condition.left} ${condition.operator} ${formatEligibilityValue(condition.right)}`);
    }
    lines.push(`${pad}}`);
  }
};

const formatEligibilityValue = (value: string | number | boolean | null | undefined): string => {
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (!value) return 'null';
  return /^[A-Za-z_][\w_]*(\.[A-Za-z_][\w_]*)*$/.test(value) ? value : JSON.stringify(value);
};

const appendDictionaryProvider = (lines: string[], provider: ConfigDictionaryProvider, indent: number): void => {
  const pad = ' '.repeat(indent);
  lines.push(`${pad}dictionaryProvider ${toDslId(provider.name, 'DictionaryProvider')} {`);
  for (const key of ['code', 'value', 'label', 'active', 'state', 'order'] as const) {
    const field = provider[key];
    if (field) lines.push(`${pad}  ${key} ${toDslId(field, 'field')}`);
  }
  lines.push(`${pad}}`);
};

const formatField = (field: ConfigField): string => {
  const type = toDslType(field.type);
  const cardinality = field.cardinality === 'Multiple'
    ? field.optional ? '[]?' : '[]'
    : field.optional ? '?' : '';
  const attributes = [
    field.idAttribute ? 'id' : '',
    field.generated ? 'generated' : '',
    field.technicalAttribute ? 'technical' : '',
    field.query ? 'query' : '',
    field.display ? 'display' : '',
    field.uploadFile ? 'uploadFile' : '',
    field.file ? 'file' : '',
    field.portOutput ? 'portOutput' : ''
  ].filter(Boolean);
  const prefix = `${toDslId(field.name, 'field')}: ${type}${cardinality}${attributes.length ? ` ${attributes.join(' ')}` : ''}${field.numbering ? ` by ${field.numbering.capability} rule ${quote(field.numbering.rule)}` : ''}`;
  const dictionary = field.dictionary ? ` dictionary ${quote(field.dictionary)}` : '';
  const mapping = formatMapping(field);
  if (field.example && !mapping.details) {
    return `${prefix}${dictionary}${mapping.inline} { example ${quote(field.example)} }`;
  }
  if (field.example && mapping.details) {
    return `${prefix}${dictionary}${mapping.inline} { ${mapping.details} example ${quote(field.example)} }`;
  }
  return `${prefix}${dictionary}${mapping.inline}${mapping.details ? ` { ${mapping.details} }` : ''}`;
};

const toDslType = (value: string | undefined): string => {
  const parts = (value || 'String').split('.').filter(Boolean);
  if (parts.length === 0) return 'String';
  return parts.map((part, index) => toDslId(part, index === 0 ? 'String' : 'Type')).join('.');
};

const formatMapping = (field: ConfigField): { inline: string; details?: string } => {
  const mapping = field.mappings?.[0];
  if (typeof mapping === 'string') {
    return { inline: ` from ${formatSources([mapping])}` };
  }
  if (!mapping) {
    return { inline: field.derived ? ' derived' : '' };
  }

  const sources = mapping.from ?? [];
  if (mapping.type !== 'DERIVED') {
    return { inline: sources.length ? ` from ${formatSources(sources)}` : '' };
  }
  const calc = mapping.calculation;
  if (calc) {
    const value = calc.kind === 'clear' ? 'null' : calc.kind === 'constant' ? calc.value
      : `${formatSources(sources)} + ${calc.by}`;
    return { inline: ` derived = ${value}` };
  }
  if (!mapping.rule && !mapping.lookup) {
    return { inline: sources.length ? ` derived from ${formatSources(sources)}` : ' derived' };
  }

  const projectionLookup = formatProjectionLookup(field, mapping.lookup);
  if (projectionLookup) {
    return {
      inline: ` derived from ${projectionLookup.source} by ${formatLookupKey(projectionLookup.keys)}`,
      ...(mapping.rule ? { details: `rule ${quote(mapping.rule)}` } : {})
    };
  }

  const inlineLookup = formatInlineLookup(field, sources, mapping.lookup);
  if (inlineLookup) {
    return {
      inline: `${sources.length ? ` derived from ${formatSources(sources)}` : ' derived'} by ${formatSources([inlineLookup])}`,
      ...(mapping.rule ? { details: `rule ${quote(mapping.rule)}` } : {})
    };
  }

  const lookupDetails = formatLookupDetails(mapping.lookup);
  return {
    inline: ' derived',
    details: [
      sources.length ? `from ${formatSources(sources)}` : '',
      lookupDetails,
      mapping.rule ? `rule ${quote(mapping.rule)}` : ''
    ].filter(Boolean).join(' ')
  };
};

const formatProjectionLookup = (
  field: ConfigField,
  lookup?: ConfigDerivedLookup
): { source: string; key: string; keys: string[] } | undefined => {
  const keys = lookupKeys(lookup);
  if (keys.length === 0 || !lookup?.cacheProjection) return undefined;
  if (lookup.cacheStrategy) return undefined;
  if (lookup.missingValuePolicy && lookup.missingValuePolicy !== 'keep') return undefined;
  if (lookup.targetField && lookup.targetField !== field.name) return undefined;

  const sourceField = lookup.sourceField || field.name;
  if (!sourceField) return undefined;
  return {
    source: `${toDslId(lookup.cacheProjection, 'Projection')}.${formatSources([sourceField])}`,
    key: keys[0],
    keys
  };
};

const formatInlineLookup = (
  field: ConfigField,
  sources: string[],
  lookup?: ConfigDerivedLookup
): string | undefined => {
  const keys = lookupKeys(lookup);
  if (!lookup || keys.length !== 1 || sources.length !== 1) return undefined;
  if (lookup.cacheProjection || lookup.cacheStrategy || lookup.missingValuePolicy) return undefined;
  if (lookup.targetField && lookup.targetField !== field.name) return undefined;

  const source = sources[0];
  const sourceParts = source.split('.').filter(Boolean);
  const inferredSourceEvent = sourceParts.length > 1 ? sourceParts[0] : undefined;
  const inferredSourceField = sourceParts.length > 1 ? sourceParts.slice(1).join('.') : source;
  if (lookup.sourceEvent && lookup.sourceEvent !== inferredSourceEvent) return undefined;
  if (lookup.sourceField && lookup.sourceField !== inferredSourceField && lookup.sourceField !== source) return undefined;
  return keys[0];
};

const formatLookupDetails = (lookup?: ConfigDerivedLookup): string => {
  if (!lookup) return '';
  return [
    lookupKeys(lookup).length ? `lookup key ${formatLookupKey(lookupKeys(lookup))}` : '',
    lookup.sourceEvent ? `source event ${eventReference(lookup.sourceEvent)}` : '',
    lookup.sourceField ? `source field ${formatSources([lookup.sourceField])}` : '',
    lookup.targetField ? `target field ${formatSources([lookup.targetField])}` : '',
    lookup.cacheProjection ? `cache projection ${toDslId(lookup.cacheProjection, 'Projection')}` : '',
    lookup.cacheStrategy ? `cache strategy ${toDslId(lookup.cacheStrategy, 'Strategy')}` : '',
    lookup.missingValuePolicy ? `missing policy ${toDslId(lookup.missingValuePolicy, 'policy')}` : ''
  ].filter(Boolean).join(' ');
};

const lookupKeys = (lookup?: ConfigDerivedLookup): string[] =>
  lookup?.keys?.length ? lookup.keys : lookup?.key ? [lookup.key] : [];

const formatLookupKey = (keys: string[]): string =>
  formatSources(keys);

const formatSources = (sources: string[]): string =>
  sources
    .map((source) => source.split('.').map((part) => toDslId(part, 'Source')).join('.'))
    .join(', ');

const runCli = (): void => {
  const input = process.argv[2];
  if (!input) {
    console.error('Usage: npm run config:to-medol -- ../b-config.json');
    process.exitCode = 1;
    return;
  }

  const config = JSON.parse(readFileSync(input, 'utf8')) as ConfigRoot;
  console.log(`// Generated from ${quote(basename(input))}`);
  console.log(configToDsl(config));
};

if (process.argv[1]?.endsWith('configToDsl.ts')) {
  runCli();
}
