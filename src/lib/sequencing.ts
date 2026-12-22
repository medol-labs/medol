import { eventIndex } from './eventReferences';
import type { EmField, EmModel, EmSequenceBinding, EmSequenceKeyType, MedolDiagnostic } from './model';

function keyType(field: EmField, path: string, fail: (message: string) => void): EmSequenceKeyType | undefined {
  if (field.cardinality && field.cardinality !== 'Single') {
    fail(`${path} must be a required scalar, found ${field.cardinality}.`);
  } else if (field.type === 'UUID' || field.type === 'Long' || field.type === 'String') {
    return field.type;
  } else {
    fail(`${path} must have type UUID, Long or String, found ${field.type}.`);
  }
}

/** Run after reference resolution. Only explicit declarations participate in this pass. */
export function resolveSequencing(model: EmModel): MedolDiagnostic[] {
  const consumers = model.contexts.flatMap(context =>
    [...context.looseElements, ...context.slices.flatMap(slice => slice.elements),
      ...context.aggregates.flatMap(owner => owner.slices.flatMap(slice => slice.elements))]
      .filter(element => element.sequencing)
      .map(element => ({context, element})));
  if (!consumers.length) return [];

  const events = eventIndex(model);
  const issues: MedolDiagnostic[] = [];
  for (const {context, element} of consumers) {
    const sequence = element.sequencing!;
    const range = sequence.sourceRange ?? element.sourceRange;
    const fail = (reason: string) => {
      issues.push({message: `${context.name}.${element.name} sequence: ${reason}`, sourceName: range?.sourceName, range});
    };
    if (sequence.mode === 'KEYED') sequence.bindings = [];
    if (element.sync || Object.entries(element.metadata ?? {}).some(([key, value]) =>
      /^on\d*Kind$/.test(key) && value === 'todo')) {
      fail('only event consumers support sequencing. Remove it from sync projections or on todo triggers.');
      continue;
    }
    const inputs = new Set(model.edges.filter(edge => edge.target === element.id &&
      (edge.label === 'reactsTo' || edge.label === (element.kind === 'automation' ? 'triggers' : 'updates')))
      .map(edge => edge.source));
    if (!inputs.size) {
      fail('requires an event trigger or subscription.');
      continue;
    }
    // Unresolved edges have their own diagnostics. Never publish partial bindings.
    if (sequence.mode === 'SERIAL' || [...inputs].some(id => !events.byId.has(id))) continue;

    const start = issues.length;
    let paths = [sequence.source];
    let expected: EmSequenceKeyType | undefined;
    if (element.kind === 'readmodel') {
      const ids = element.fields.filter(field => field.attributes.includes('id'));
      if (ids.length !== 1 || ids[0].name !== sequence.source) {
        fail(`${sequence.source} must name the projection's single id field.`);
        continue;
      }
      const id = ids[0];
      expected = keyType(id, id.name, fail);
      if (!expected) continue;
      if (id.mapping?.kind !== 'from' || !id.mapping.sources.length || id.mapping.lookup || id.mapping.rule) {
        fail(`${id.name} requires direct event field sources using from.`);
        continue;
      }
      paths = id.mapping.sources;
    } else if (element.metadata?.fanOutSource) {
      fail('fan-out requires sequence serial. A list or item alias cannot identify the whole event.');
      continue;
    }

    const bindings = new Map<string, EmSequenceBinding>();
    for (const path of paths) {
      const parts = path.split('.');
      if (parts.length !== 2 && parts.length !== 3) {
        fail(`expected Event.field or Context.Event.field, found ${path}.`);
        continue;
      }
      const field = parts.pop()!;
      const ref = parts.join('.');
      const matches = events.candidates(context.id, ref);
      if (matches.length !== 1) {
        fail(matches.length ? `ambiguous event ${ref}. Qualify it with its context.` : `unknown event ${ref}.`);
        continue;
      }
      const {element: event, context: publisher} = matches[0];
      if (!inputs.has(event.id)) {
        fail(`${ref} is not a trigger or subscription of this consumer.`);
        continue;
      }
      const fields = event.fields.filter(f => f.name === field);
      if (fields.length !== 1) {
        fail(`expected one declared top-level event field at ${path}.`);
        continue;
      }
      const type = keyType(fields[0], path, fail);
      if (!type) continue;
      if (expected && type !== expected) {
        fail(`${path} has type ${type}, expected projection key type ${expected}.`);
        continue;
      }
      if (bindings.has(event.id)) {
        fail(`multiple key sources for ${publisher.name}.${event.name}.`);
        continue;
      }
      bindings.set(event.id, {eventId: event.id, context: publisher.name, event: event.name,
        field, type, sourceRange: fields[0].sourceRange});
    }
    if (issues.length !== start) continue;
    for (const input of inputs) {
      if (bindings.has(input)) continue;
      const event = events.byId.get(input)!;
      fail(`no key source for ${event.context.name}.${event.element.name}.`);
    }
    if (issues.length === start) sequence.bindings = [...bindings.values()];
  }
  return issues;
}
