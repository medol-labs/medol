import type { EmModel, EmElement } from './model';

export interface QueryAccessCheck {
  context: string;
  command?: string;
  screen?: string;
  actor: string;
  sourceContext: string;
  readModel: string;
  action: 'read' | 'list';
  mode: 'explicit' | 'context';
  granted: boolean;
}

const code = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();

export function queryAccess(model: EmModel) {
  const errors = new Set<string>();
  const checks = new Map<string, QueryAccessCheck>();
  const views: Array<{ context: string; view: EmElement }> = [];
  const actors = new Map<string, Set<string>>();
  const uses: Array<{context: string; consumer: EmElement; names: string[]}> = [];
  for (const context of model.contexts) {
    const local = new Set<string>();
    actors.set(context.name, local);
    const slices = [...context.slices, ...context.aggregates.flatMap(a => a.slices)];
    for (const slice of slices) {
      const names = slice.elements.filter(e => e.kind === 'actor').map(e => e.name);
      for (const name of names) local.add(name);
      for (const consumer of slice.elements) {
        if (consumer.kind === 'command' || consumer.kind === 'screen') {
          uses.push({context: context.name, consumer, names});
        }
      }
    }
    for (const view of [...context.looseElements, ...slices.flatMap(s => s.elements)]) {
      if (view.kind === 'readmodel') views.push({context: context.name, view});
    }
  }

  const all = new Set([...actors.values()].flatMap(set => [...set]));
  for (const {context, view} of views) {
    if (!view.queryGrants) continue;
    const label = `Readmodel ${context}.${view.name}`;
    if (views.some(v => v.view.id !== view.id && code(v.view.name) === code(view.name))) {
      errors.add(`${label}: query permission code ${code(view.name)} collides with another readmodel.`);
    }
    const seen = new Set<string>();
    for (const {actor, actions} of view.queryGrants) {
      if (!all.has(actor)) errors.add(`${label}: unknown actor ${actor}.`);
      if ([...all].some(name => name !== actor && code(name) === code(actor))) {
        errors.add(`${label}: actor ${actor} collides with another IAM role.`);
      }
      if (seen.has(actor)) errors.add(`${label}: duplicate allow for actor ${actor}.`);
      seen.add(actor);
      if (!actions.length || new Set(actions).size !== actions.length) {
        errors.add(`${label}: expected distinct read or list actions for ${actor}.`);
      }
    }
  }

  // Event lineage and background processing never confer actor rights.
  for (const {context, consumer, names} of uses) {
    if (!names.length) continue;
    const screen = consumer.kind === 'screen';
    const ui = consumer.ui?.type;
    if (screen && ui !== 'list' && ui !== 'detail') continue;
    const paths = screen ? [consumer.name] : consumer.fields.flatMap(field => field.mapping?.sources ?? []);
    for (const path of new Set(paths)) {
      const matches = views.filter(({context: owner, view}) => screen
        ? path === view.name
        : path.startsWith(`${owner}.${view.name}.`) || path.startsWith(`${view.name}.`));
      const local = matches.filter(v => v.context === context);
      const candidates = local.length ? local : matches;
      if (candidates.length !== 1) {
        if (candidates.some(v => v.view.queryGrants)) errors.add(`${context}.${consumer.name}: ambiguous query source ${path}.`);
        continue;
      }
      const {context: sourceContext, view} = candidates[0];
      if (sourceContext === context && !view.queryGrants) continue;
      const action = (screen ? ui === 'list' : view.listElement) ? 'list' : 'read';
      for (const actor of names) {
        const granted = view.queryGrants
          ? view.queryGrants.some(g => g.actor === actor && g.actions.includes(action))
          : actors.get(sourceContext)!.has(actor);
        const check: QueryAccessCheck = {context, actor, sourceContext, readModel: view.name,
          ...(screen ? {screen: consumer.name} : {command: consumer.name}),
          action, mode: view.queryGrants ? 'explicit' : 'context', granted};
        checks.set(JSON.stringify(check), check);
        if (!granted && view.queryGrants) errors.add(queryAccessMessage(check));
      }
    }
  }
  return {errors: [...errors], checks: [...checks.values()]};
}

export function queryAccessMessage(check: QueryAccessCheck) {
  const kind = check.screen ? 'Screen' : 'Command';
  return `${kind} ${check.context}.${check.screen ?? check.command}: actor ${check.actor} lacks ${check.action} on ${check.sourceContext}.${check.readModel}.`;
}
