import { humanize } from '../../lib/name';
import {
  type JourneyBinding, type JourneyBody, type JourneyCatalog, type JourneyField,
  type JourneyFlow, type JourneyRow, type JourneyValue
} from '../../contracts/journeyAcceptance';

export const journeyPhases = ['given', 'when', 'then'] as const;
export type JourneyPhase = typeof journeyPhases[number];

export function stepTitle(row: JourneyRow, catalog: JourneyCatalog, flows: JourneyFlow[]): string {
  if (row.kind === 'prepare') return flows.find(flow => flow.id === row.flow)?.title ?? 'Choose how to prepare data';
  if (row.kind === 'command') return catalog.commands.find(op => op.id === row.elementId)?.label ?? 'Choose a business action';
  if (row.kind === 'observe') return catalog.observations.find(op => op.id === row.elementId)?.label ?? 'Choose a business result';
  return row.kind === 'foreach' ? 'Check each member' : 'Compare values';
}

type BindingScope = {
  parameters: JourneyBody['parameters'];
  outputs: { step: string; value: JourneyValue }[];
  item?: JourneyValue;
};

export function uniqueFieldBinding(field: JourneyField, scope: BindingScope, parametersOnly = false): JourneyBinding | undefined {
  const candidates: JourneyBinding[] = [];
  const compatible = (value?: JourneyValue) => value?.type && value.type === field.value.type
    && (!value.nullable || field.value.nullable)
    && (field.value.minimum === undefined || (value.minimum ?? -Infinity) >= field.value.minimum)
    && (field.value.maximum === undefined || (value.maximum ?? Infinity) <= field.value.maximum);
  if (Object.hasOwn(scope.parameters, field.name) && compatible(scope.parameters[field.name])) {
    candidates.push({ parameter: field.name });
  }
  if (!parametersOnly) {
    for (const output of scope.outputs) {
      if (output.value.fields && Object.hasOwn(output.value.fields, field.name) && compatible(output.value.fields[field.name])) {
        candidates.push({ output: { step: output.step, path: [field.name] } });
      }
    }
    if (scope.item?.fields && Object.hasOwn(scope.item.fields, field.name) && compatible(scope.item.fields[field.name])) {
      candidates.push({ item: [field.name] });
    }
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function suggestedInputs(fields: JourneyField[], scope: BindingScope, parametersOnly = false) {
  return Object.fromEntries(fields.filter(field => field.required).flatMap(field => {
    const value = uniqueFieldBinding(field, scope, parametersOnly);
    return value ? [[field.name, value]] : [];
  }));
}

export function initialLookup(fields: JourneyField[], scope: BindingScope): Extract<JourneyRow, { kind: 'observe' }>['match'] {
  const keys = fields.filter(field => field.filter && field.key);
  if (!keys.length) return [];
  const bindings = keys.map(field => {
    // Lookup values cannot be null. A nullable observation remains an explicit author choice.
    const value = uniqueFieldBinding({ ...field, value: { ...field.value, nullable: false } }, scope);
    return value && { field: field.name, value };
  });
  return bindings.every(value => value !== undefined) ? bindings : [];
}

type SummaryRow = { id: string; title: string; lines: string[]; children?: SummaryRow[] };
export function summarizeJourney(body: JourneyBody, catalog: JourneyCatalog, flows: JourneyFlow[]): Record<JourneyPhase, SummaryRow[]> {
  const steps = new Map<string, string>();
  const name = (field: string) => humanize(field).replace(/^./, letter => letter.toUpperCase());
  function binding(value: JourneyBinding): string {
    if ('literal' in value) return value.literal === null ? 'empty' : typeof value.literal === 'string' ? `“${value.literal}”` : String(value.literal);
    if ('parameter' in value) return `the ${name(value.parameter)} parameter`;
    if ('item' in value) return value.item.length ? `${value.item.map(name).join(' › ')} of the current member` : 'the current member';
    const field = value.output.path.map(name).join(' › ');
    return `${field ? field + ' from ' : ''}${steps.get(value.output.step) ?? 'an unavailable step'}`;
  }

  function summary(row: JourneyRow, label: string): SummaryRow {
    const title = stepTitle(row, catalog, flows);
    let lines: string[];
    let children: SummaryRow[] | undefined;
    if (row.kind === 'command' || row.kind === 'prepare') {
      const fields = row.kind === 'command' ? catalog.commands.find(op => op.id === row.elementId)?.fields
        : Object.keys(flows.find(flow => flow.id === row.flow)?.inputs ?? {}).map(field => ({ name: field, required: true }));
      lines = Object.entries(row.inputs).map(([field, value]) => `${name(field)} uses ${binding(value)}`);
      if (row.kind === 'command' && row.target) lines.push(`Run this action for the participant selected by ${binding(row.target)}`);
      for (const field of fields ?? []) {
        if (field.required && !Object.hasOwn(row.inputs, field.name)) lines.push(`Choose a value for ${name(field.name)}`);
      }
    } else if (row.kind === 'observe') {
      lines = row.match.map(match => {
        const field = name(match.field);
        if (match.operator !== 'specified') return `Find records where ${field} equals ${binding(match.value)}`;
        if ('literal' in match.value && typeof match.value.literal === 'boolean') {
          return `Find records where ${field} ${match.value.literal ? 'has a value' : 'is empty'}`;
        }
        return `Check whether ${field} has a value, as specified by ${binding(match.value)}`;
      });
      if (!row.match.length) lines.push('Choose how to identify the records');
      lines.push('literal' in row.count && row.count.literal === null ? 'Choose how many records to expect'
        : `Expect exactly ${binding(row.count)} matching ${'literal' in row.count && row.count.literal === 1 ? 'record' : 'records'}`);
      for (const [field, value] of Object.entries(row.fields ?? {})) lines.push(`${name(field)} must equal ${binding(value)}`);
      for (const field of row.nonNullFields ?? []) lines.push(`${name(field)} must have a value`);
      if (row.target) lines.push(`Check the participant selected by ${binding(row.target)}`);
      if (row.timeoutMs) lines.push(`Allow up to ${row.timeoutMs / 1000} seconds for the result`);
    } else if (row.kind === 'compare') {
      lines = [`${binding(row.left)} must equal ${binding(row.right)}`];
      if (row.nonNull) lines.push('Both values must be present');
    } else {
      lines = [`Check every member of ${binding(row.items)}`];
      children = row.rows.map((child, index) => summary(child, `${label}.${index + 1}`));
      for (const child of row.rows) steps.delete(child.id);
    }
    steps.set(row.id, `${label} (${title.split(' › ').at(-1)})`);
    return { id: row.id, title, lines, children };
  }

  return {
    given: body.given.map((row, index) => summary(row, `Given ${index + 1}`)),
    when: body.when.map((row, index) => summary(row, `When ${index + 1}`)),
    then: body.then.map((row, index) => summary(row, `Then ${index + 1}`))
  };
}
