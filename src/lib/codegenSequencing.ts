import type { CodegenContext, CodegenElement, CodegenField, CodegenFieldSource, CodegenModel } from './codegenModel';
import type { EmSequenceKeyType } from './model';

export interface CodegenSequenceBinding {
  eventId: string;
  context: string;
  event: string;
  path: [string];
  type: EmSequenceKeyType;
}

type Target = { context: string; name: string; field: string };
export type CodegenSequencing =
  | { version: 1; mode: 'SERIAL'; origin: 'EXPLICIT' }
  | { version: 1; mode: 'KEYED'; origin: 'EXPLICIT' | 'PROJECTION_ID';
      target: Target; bindings: CodegenSequenceBinding[] };

export type SequenceDeclaration = { mode: 'SERIAL' } |
  { mode: 'KEYED'; bindings: CodegenSequenceBinding[] };

type Element = CodegenElement | NonNullable<CodegenContext['standaloneElements']>[number];
export interface SequencingReview {
  id: string;
  context: string;
  name: string;
  reason: string;
}

function scalar(field: CodegenField): field is CodegenField & {type: EmSequenceKeyType} {
  return field.cardinality === 'Single' && field.optional === false && !field.typeRef &&
    (field.type === 'UUID' || field.type === 'Long' || field.type === 'String');
}

// Resolve short source paths again for imported JSON. A valid ID alone does
// not establish that an ambiguous or shadowed field path selects that event.
function eventResolver(events: Iterable<CodegenElement>) {
  const index = new Map<string, CodegenElement[]>();
  for (const event of events) {
    for (const ref of [event.name, event.modelContext + '.' + event.name]) {
      index.set(ref, [...index.get(ref) ?? [], event]);
    }
  }
  return (context: string, path: string) => {
    const matches = index.get(path) ?? [];
    const local = matches.filter(e => e.modelContext === context);
    const candidates = local.length ? local : matches;
    return candidates.length === 1 ? candidates[0] : undefined;
  };
}

type Resolve = ReturnType<typeof eventResolver>;
type EventRef = NonNullable<CodegenFieldSource['eventRefs']>[number];

function resolvedSource(context: string, ref: EventRef, resolve: Resolve) {
  if (!Array.isArray(ref.members) || ref.members.length !== 1 || !ref.members[0]) return false;
  const parts = ref.path.split('.');
  if (parts.pop() !== ref.members[0]) return false;
  const event = resolve(context, parts.join('.'));
  return event && event.id === ref.id && event.modelContext === ref.context && event.name === ref.name;
}

function directId(item: Element, resolve: Resolve) {
  const ids = item.fields.filter(f => f.idAttribute);
  const id = ids[0];
  const source = id?.source;
  if (ids.length !== 1 || id.generated || !scalar(id) || source?.kind !== 'direct' ||
      source.lookup || source.rule || source.calculation || !Array.isArray(source.eventRefs) || !source.eventRefs.length || !Array.isArray(source.from) ||
      source.from.length !== source.eventRefs.length || new Set(source.from).size !== source.from.length ||
      new Set(source.eventRefs.map(r => r.path)).size !== source.from.length ||
      !source.eventRefs.every(r => source.from.includes(r.path) && resolvedSource(item.modelContext, r, resolve))) return;
  return {id, refs: source.eventRefs};
}

// Never merge command identities on key type or field spelling alone.
function automationTarget(model: CodegenModel, item: Element, event: CodegenElement, binding: CodegenSequenceBinding, resolve: Resolve): Target {
  const commands = item.dependencies.filter(d => d.direction === 'OUTBOUND' && d.elementType === 'COMMAND');
  const [field] = binding.path;
  const local = {context: event.modelContext, name: event.name, field};
  if (commands.length !== 1) return local;
  const candidates = model.slices.flatMap(s => s.commands).filter(c => c.id === commands[0].id);
  if (candidates.length !== 1) return local;
  const command = candidates[0];
  const key = directId(command, resolve);
  const refs = key?.refs.filter(r => r.id === event.id);
  if (!key || key.id.type !== binding.type || refs?.length !== 1 || refs[0].members[0] !== field) return local;
  const owners = new Map(model.transitions.filter(t => t.command?.id === command.id && t.context === command.modelContext)
    .map(t => [t.owner.id, t.owner.name]));
  const name = owners.size === 1 ? [...owners.values()][0] : command.aggregate?.name ?? command.name;
  return {context: command.modelContext, name, field: key.id.name};
}

function projectionBindings(item: Element, inputs: Map<string, CodegenElement>, resolve: Resolve) {
  const key = directId(item, resolve);
  if (!key || key.refs.length !== inputs.size) return;
  const bindings: CodegenSequenceBinding[] = [];
  for (const event of inputs.values()) {
    const refs = key.refs.filter(r => r.id === event.id);
    if (refs.length !== 1) return;
    const [name] = refs[0].members;
    const fields = event.fields.filter(f => f.name === name);
    if (fields.length !== 1 || !scalar(fields[0]) || fields[0].type !== key.id.type) return;
    bindings.push({eventId: event.id, context: event.modelContext, event: event.name, path: [name], type: fields[0].type});
  }
  // Stable across source file order, subscription order and localized titles.
  bindings.sort((a,b) => {
    const x = a.context + '.' + a.event, y = b.context + '.' + b.event;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return {target: {context: item.modelContext, name: item.name, field: key.id.name}, bindings};
}

function sameBindings(actual: CodegenSequenceBinding[], expected: CodegenSequenceBinding[]) {
  return Array.isArray(actual) && actual.length === expected.length && expected.every(b => {
    const matches = actual.filter(a => a?.eventId === b.eventId);
    const a = matches[0];
    return matches.length === 1 && a.context === b.context && a.event === b.event && a.type === b.type &&
      Array.isArray(a.path) && a.path.length === 1 && a.path[0] === b.path[0];
  });
}

/** Declarations are supplied only at export. JSON validation never enriches or repairs the input. */
function check(model: CodegenModel, declarations?: Map<string, SequenceDeclaration>): SequencingReview[] {
  const reviews: SequencingReview[] = [];
  const events = new Map<string, CodegenElement>();
  const ambiguous = new Set<string>();
  const items: Element[] = [];
  const containers = new Map<Element, string>();
  for (const s of model.slices) {
    for (const e of s.events) {
      if (events.has(e.id) || e.modelContext !== s.context) ambiguous.add(e.id);
      events.set(e.id, e);
    }
    for (const item of [...s.events, ...s.commands, ...s.processors, ...s.readmodels, ...s.screens]) {
      containers.set(item, s.context);
      items.push(item);
    }
  }
  for (const c of model.contexts) for (const item of c.standaloneElements ?? []) {
    containers.set(item, c.name);
    items.push(item);
  }
  const resolve = eventResolver(events.values());
  const pending = new Set(declarations?.keys());
  const syncSources = new Set(items.filter(e => e.syncSource).map(e => e.syncSource));
  for (const item of items) {
    const {id, modelContext: context, name} = item;
    const policy = declarations ? declarations.get(id) : item.sequencing;
    const fail = (reason: string): never => { throw new Error(`${context}.${name} sequencing: ${reason}`); };
    const review = (reason: string) => {
      if (policy !== undefined) fail(reason);
      reviews.push({id, context, name, reason});
    };
    if (policy !== undefined) {
      if (declarations && !pending.delete(id)) fail('duplicate consumer identity');
      if (!policy || (!declarations && item.sequencing?.version !== 1)) fail('unsupported sequencing version');
      if (policy.mode !== 'KEYED' && policy.mode !== 'SERIAL') fail('unknown mode');
      if (!declarations && item.sequencing?.origin !== 'EXPLICIT' &&
          !(item.type === 'READMODEL' && policy.mode === 'KEYED' && item.sequencing?.origin === 'PROJECTION_ID')) {
        fail('invalid origin');
      }
    }
    const inbound = (item.dependencies ?? []).filter(d => d.direction === 'INBOUND' && d.elementType === 'EVENT');
    if (!inbound.length || item.sync || !['READMODEL','PROCESSOR'].includes(item.type) ||
        Object.entries(item.metadata ?? {}).some(([k,v]) => /^on\d*Kind$/.test(k) && v === 'todo')) {
      if (policy !== undefined) fail('requires an asynchronous event consumer');
      continue;
    }
    const inputs = new Map<string, CodegenElement>();
    for (const d of inbound) {
      const event = events.get(d.id);
      if (!event || !event.id || event.type !== 'EVENT' || ambiguous.has(d.id) || event.name !== d.name || event.modelContext !== d.context) break;
      inputs.set(event.id, event);
    }
    if (inputs.size !== inbound.length) {
      review('unresolved or duplicate event dependency');
      continue;
    }
    if (!id || !name || !context || containers.get(item) !== context ||
        Object.entries(item.metadata ?? {}).some(([key, ref]) => /^on\d*$/.test(key) &&
          !inputs.has(resolve(context, ref)?.id ?? ''))) {
      review('consumer context or event trigger does not match its dependencies');
      continue;
    }
    if (policy?.mode === 'SERIAL') {
      if ('bindings' in policy || 'target' in policy) fail('serial policy cannot carry a target or bindings');
      if (declarations) item.sequencing = {version: 1, mode: 'SERIAL', origin: 'EXPLICIT'};
      continue;
    }
    let target: Target;
    let bindings: CodegenSequenceBinding[];
    if (item.type === 'PROCESSOR') {
      if (!policy) {
        review('automation requires an explicit policy');
        continue;
      }
      const binding = policy.bindings?.[0];
      const event = inputs.get(binding?.eventId);
      const fields = event?.fields.filter(f => f.name === binding?.path?.[0]) ?? [];
      if (item.metadata?.fanOutSource || inputs.size !== 1 || !event || fields.length !== 1 || !scalar(fields[0])) {
        fail('expected a single trigger and required scalar event field');
        continue;
      }
      bindings = [{context: event.modelContext, eventId: event.id, event: event.name, type: fields[0].type, path: [fields[0].name]}];
      target = automationTarget(model, item, event, bindings[0], resolve);
    } else {
      const inferred = declarations ? !policy : item.sequencing?.origin === 'PROJECTION_ID';
      if (item.projectionExtension || (inferred && (item.todo || item.syncSource || syncSources.has(name) ||
          syncSources.has(context + '.' + name) || item.fields.some(f => f.source?.lookup)))) {
        review('special projection requires review');
        continue;
      }
      const proof = projectionBindings(item, inputs, resolve);
      if (!proof) {
        review('expected one direct projection ID source per subscribed event with matching scalar types');
        continue;
      }
      ({target, bindings} = proof);
    }
    if (policy && !sameBindings(policy.bindings, bindings)) fail('bindings do not match event dependencies and field sources');
    if (declarations) {
      item.sequencing = {version: 1, mode: 'KEYED', origin: policy ? 'EXPLICIT' : 'PROJECTION_ID', target, bindings};
    } else if (item.sequencing?.mode === 'KEYED') {
      const actual = item.sequencing.target;
      if (actual?.context !== target.context || actual.name !== target.name || actual.field !== target.field) fail('inconsistent target');
    } else {
      review('no sequencing contract');
    }
  }
  if (pending.size) throw new Error('Missing sequencing consumer: ' + [...pending].join(', '));
  return reviews;
}

export function compileSequencing(model: CodegenModel, declarations: Map<string, SequenceDeclaration>) {
  return check(model, declarations);
}

export function validateCodegenSequencing(model: CodegenModel, strict = false) {
  const reviews = check(model);
  if (strict && reviews.length) throw new Error(reviews.map(r => r.context + '.' + r.name + ': ' + r.reason).join('\n'));
  return reviews;
}
