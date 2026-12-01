import {
  journeyRowOutput, matchesJourneyScalar, resolveJourneyPath,
  type JourneyBinding, type JourneyCatalog, type JourneyDraft, type JourneyField, type JourneyRow, type JourneyValue
} from '../contracts/journeyAcceptance';
import { modelToCodegenModel, type CodegenField } from '../lib/codegenModel';
import { parseMedol } from '../lib/dslParser';

export function buildJourneyCatalog(dsl: string): JourneyCatalog {
  const parsed = parseMedol(dsl);
  if (parsed.diagnostics.length) throw new Error('The saved model has validation errors.');
  const model = modelToCodegenModel(parsed);
  const typeDefinition = (type: string, context: string) => model.valueTypes.find(value => value.name === type && value.context === context)
    ?? model.valueTypes.find(value => type === value.context + '.' + value.name)
    ?? model.valueTypes.find(value => value.name === type);
  const normalize = (type: string, context: string, visited = new Set<string>()): string | undefined => {
    if (visited.has(type)) return undefined;
    visited.add(type);
    const valueType = typeDefinition(type, context);
    if (valueType?.kind === 'object') return undefined;
    if (valueType?.kind === 'enum' || type.endsWith('Enum') || type.endsWith('.State')) return 'String';
    if (valueType?.kind === 'scalar' && valueType.baseType) return normalize(valueType.baseType, valueType.context, visited);
    if (['Int', 'Integer', 'Long', 'Short', 'Byte'].includes(type)) return 'Int';
    if (['Number', 'Decimal', 'BigDecimal', 'Double', 'Float'].includes(type)) return 'Number';
    if (['String', 'Text', 'Date', 'DateTime', 'LocalDate', 'LocalDateTime', 'Instant'].includes(type)) return 'String';
    return ['UUID', 'Boolean'].includes(type) ? type : undefined;
  };
  const fieldValue = (field: CodegenField, nullable: boolean, context: string): JourneyValue => {
    const type = normalize(field.type, context);
    const name = field.type.replace(/\.State$/, '');
    const states = field.type.endsWith('.State') ? [...model.concepts, ...model.aggregates]
      .find(owner => owner.context === context && owner.name === name)?.states : undefined;
    const definition = typeDefinition(field.type, context);
    const options = states ?? (definition?.kind === 'enum' ? definition.values : undefined);
    return field.cardinality === 'Multiple' ? { items: { type } } : { type, nullable, ...(options?.length && { options }) };
  };
  const output = (fields: JourneyField[]): JourneyValue => ({
    fields: Object.fromEntries(fields.map(field => [field.name, field.value]))
  });
  const commands: JourneyCatalog['commands'] = [];
  const observations: JourneyCatalog['observations'] = [];
  for (const slice of model.slices) {
    for (const command of slice.commands) {
      if (command.fields.some(field => field.uploadFile)) continue;
      const response = command.fields.filter(field => !field.portOutput)
        .map(field => ({ name: field.name, value: fieldValue(field, field.optional, slice.context) }));
      const fields = command.fields.filter(field => !field.portOutput && !field.numbering).map(field => ({
        name: field.name, value: fieldValue(field, field.optional, slice.context), required: !field.optional && !field.generated
      }));
      if (fields.some(field => field.required && !field.value.type)) continue;
      commands.push({ id: command.id, label: `${slice.context} › ${command.title}`, fields,
        output: slice.aiPort || command.resultFields?.length ? undefined : output(response) });
    }
    for (const projection of slice.readmodels) {
      const fields = projection.fields.filter(field => !(model.capabilityImports.some(item => item.name === 'IdentityAccessManagement')
        && slice.context === 'IdentityAccessManagement' && projection.name === 'UserAccountCatalog' && field.name === 'passwordHash'))
        .map(field => {
          const value = fieldValue(field, true, slice.context);
          return { name: field.name, value, filter: Boolean(value.type) };
        });
      if (fields.some(field => field.filter)) observations.push({
        id: projection.id, label: `${slice.context} › ${projection.title}`, fields, output: output(fields)
      });
    }
  }
  return { commands, observations };
}

type Outputs = Map<string, JourneyValue>;
const fail = (message: string): never => { throw new Error(message); };

export function validateJourneyDraft(draft: JourneyDraft, catalog: JourneyCatalog) {
  const { body, preparation } = draft;
  if (!body.title.trim() || !body.when.length || !body.then.length) {
    fail('Enter a title and add at least one When action and one Then check.');
  }
  const ids = new Set<string>();
  let businessStarted = false;

  function rows(source: JourneyRow[], outputs: Outputs, item?: JourneyValue) {
    for (const row of source) {
      const reject = (message: string): never => fail(`${row.kind} · ${row.id}: ${message}`);
      const resolve = (binding: JourneyBinding, expected?: JourneyValue): JourneyValue => {
        if ('literal' in binding) {
          if (expected && (!expected.type || !(binding.literal === null ? expected.nullable
            : matchesJourneyScalar(binding.literal, expected.type) && (!expected.options || expected.options.includes(binding.literal))))) {
            reject(`Expected ${expected.type ?? 'a typed value'}.`);
          }
          return expected ?? { type: typeof binding.literal === 'number' ? 'Int'
            : typeof binding.literal === 'boolean' ? 'Boolean' : binding.literal === null ? undefined : 'String' };
        }
        const value = 'parameter' in binding
          ? (Object.hasOwn(body.parameters, binding.parameter) ? body.parameters[binding.parameter] : undefined)
          : 'output' in binding ? resolveJourneyPath(outputs.get(binding.output.step), binding.output.path)
            : resolveJourneyPath(item, binding.item);
        if (!value) return reject('The chosen value is unavailable in this step.');
        if (expected && (!expected.type || value.type !== expected.type || ('items' in value && value.items))) {
          reject(`Expected ${expected.type ?? 'a scalar'}.`);
        }
        return value;
      };
      if (ids.has(row.id)) reject('Duplicate step ID.');
      ids.add(row.id);

      if (row.kind === 'prepare' || row.kind === 'command') {
        let fields: JourneyField[];
        if (row.kind === 'prepare') {
          if (businessStarted) reject('Place preparation flows before all business steps.');
          const flow = preparation.flows.find(flow => flow.id === row.flow) ?? reject('Choose a preparation flow.');
          fields = Object.entries(flow.inputs).map(([name, value]) => ({ name, value, required: true }));
        } else {
          businessStarted = true;
          fields = (catalog.commands.find(op => op.id === row.elementId) ?? reject('Choose a modeled command.')).fields;
        }
        for (const field of fields) {
          if (field.required && !Object.hasOwn(row.inputs, field.name)) reject(`Choose a value for ${field.name}.`);
        }
        for (const [name, value] of Object.entries(row.inputs)) {
          if (row.kind === 'prepare' && !('literal' in value || 'parameter' in value)) reject('Use a literal or parameter for preparation.');
          const field = fields.find(field => field.name === name) ?? reject(`Unknown input ${name}.`);
          if (!field.value.type) reject(`Unsupported input type for ${name}.`);
          resolve(value, field.value);
        }
      } else if (row.kind === 'observe') {
        businessStarted = true;
        const operation = catalog.observations.find(op => op.id === row.elementId) ?? reject('Choose a modeled read model.');
        if (!row.match.length || new Set(row.match.map(match => match.field)).size !== row.match.length) {
          reject('Choose at least one unique lookup field.');
        }
        for (const match of row.match) {
          const field = operation.fields.find(field => field.name === match.field && field.filter) ?? reject('Unsupported lookup field.');
          resolve(match.value, match.operator === 'specified' ? { type: 'Boolean' } : { ...field.value, nullable: false });
        }
        resolve(row.count, { type: 'Int' });
        const count = 'literal' in row.count ? row.count.literal : undefined;
        if (typeof count === 'number' && count < 0) reject('Record count must be nonnegative.');
        if ((row.fields || row.nonNullFields) && count !== 1) reject('Field checks require exactly one record.');
        for (const [name, value] of Object.entries(row.fields ?? {})) {
          const field = operation.fields.find(field => field.name === name) ?? reject(`Unknown field ${name}.`);
          resolve(value, field.value);
        }
        if (new Set(row.nonNullFields).size !== (row.nonNullFields?.length ?? 0)
            || row.nonNullFields?.some(name => !operation.fields.some(field => field.name === name))) {
          reject('Choose unique, modeled fields for presence checks.');
        }
        if (row.target) resolve(row.target, { type: 'Int' });
      } else if (row.kind === 'compare') {
        const expected = resolve('literal' in row.left ? row.right : row.left);
        if (!expected.type || expected.items || expected.fields) reject('Compare two scalar values.');
        resolve(row.left, expected);
        resolve(row.right, expected);
      } else {
        const collection = resolve(row.items).items ?? reject('Choose a collection from an earlier step.');
        if (!row.rows.length) reject('Add at least one check for each member.');
        rows(row.rows, new Map(outputs), collection);
      }
      const output = journeyRowOutput(row, catalog, preparation.flows);
      if (output) outputs.set(row.id, output);
    }
  }

  const outputs: Outputs = new Map();
  rows(body.given, outputs);
  rows(body.when, outputs);
  rows(body.then, outputs);
}
