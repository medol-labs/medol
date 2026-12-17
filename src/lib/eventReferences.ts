import type { EmModel, EmElement, EmContext } from './model';

export interface EventRecord {
  context: EmContext;
  element: EmElement;
}

export function eventIndex(model: EmModel) {
  const names = new Map<string, EventRecord[]>();
  const byId = new Map<string, EventRecord>();
  for (const context of model.contexts) {
    const slices = [...context.slices, ...context.aggregates.flatMap(a => a.slices)];
    for (const element of [...context.looseElements, ...slices.flatMap(s => s.elements)]) {
      if (element.kind !== 'event' || byId.has(element.id)) continue;
      const record = {context, element};
      byId.set(element.id, record);
      for (const key of [element.name, `${context.name}.${element.name}`]) {
        names.set(key, [...(names.get(key) ?? []), record]);
      }
    }
  }
  function candidates(contextId: string, name: string) {
    const matches = names.get(name) ?? [];
    if (name.includes('.')) return matches;
    const local = matches.filter(r => r.context.id === contextId);
    return local.length ? local : matches;
  }
  function resolve(contextId: string, name: string) {
    const matches = candidates(contextId, name);
    return matches.length === 1 ? matches[0] : undefined;
  }
  return {candidates, resolve, byId};
}

export function unresolvedEvents(model: EmModel): string[] {
  const index = eventIndex(model);
  const errors: string[] = [];
  for (const edge of model.edges) {
    const ref = [edge.source, edge.target].find(id => id.startsWith('ref/event/'));
    if (!ref) continue;
    const name = ref.slice('ref/event/'.length);
    const matches = index.candidates('', name);
    errors.push(matches.length > 1
      ? `Ambiguous ${edge.label} event ${name}. Qualify the event: ${matches.map(r => r.context.name + '.' + r.element.name).join(', ')}.`
      : `Unresolved ${edge.label} reference event ${name}.`);
  }
  return [...new Set(errors)];
}
