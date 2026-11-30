import type { EmModel, EmSlice } from './model';
import { allContextSlices } from './dslParser';

export type AiPortBinding = { operation: string; input: string; invocationId: string; completionEvent: string };

export function resolveAiPort(slice: EmSlice, model: EmModel): AiPortBinding | undefined {
  const binding = slice.aiPort;
  if (!binding) return;
  const fail = (message: string): never => { throw new Error(`AI port ${slice.name}: ${message}`); };
  const imports = (model.capabilityImports ?? []).filter(entry => (entry.alias ?? entry.name) === binding.integration);
  if (imports.length !== 1 || imports[0].name !== 'AiIntegration') {
    fail(`via ${binding.integration} must reference one ai-integration import.`);
  }
  if (!/^[A-Za-z][A-Za-z0-9_.-]*@v[1-9][0-9]*$/.test(binding.operation)) {
    fail('capability must use the form Name@v1.');
  }
  const commands = slice.elements.filter(element => element.kind === 'command');
  if (!slice.port || commands.length !== 1 || !slice.elements.some(element => element.kind === 'event')) {
    fail('requires a port slice with one command and at least one event.');
  }
  const fields = commands[0].fields;
  const inputs = fields.filter(field => field.name === binding.input);
  if (inputs.length !== 1 || inputs[0].attributes.includes('portOutput')
    || ![undefined, 'Single'].includes(inputs[0].cardinality)) {
    fail(`using ${binding.input} must select a required scalar command input.`);
  }
  const ids = fields.filter(field => field.attributes.includes('id'));
  if (ids.length !== 1 || !['UUID', 'String'].includes(ids[0].type)
    || ![undefined, 'Single'].includes(ids[0].cardinality) || ids[0].name === binding.input) {
    fail('requires one separate, required UUID or String command id for invocation correlation.');
  }
  const completionEvents = new Set(slice.elements
    .filter(element => element.kind === 'gwt' && element.metadata?.when === commands[0].name)
    .map(element => element.metadata?.then)
    .filter((name): name is string => Boolean(name)));
  const [completionEvent] = completionEvents;
  if (completionEvents.size !== 1 ||
    !slice.elements.some(element => element.kind === 'event' && element.name === completionEvent)) {
    fail('requires exactly one local completion event selected by a specification when/then. Use then reject or then error for non-event outcomes.');
  }
  return { operation: binding.operation, input: binding.input, invocationId: ids[0].name, completionEvent };
}

export function aiPortDiagnostics(model: EmModel): string[] {
  return model.contexts.flatMap(context => allContextSlices(context).flatMap(slice => {
    try {
      resolveAiPort(slice, model);
      return [];
    } catch (error) {
      return [error instanceof Error ? error.message : String(error)];
    }
  }));
}
