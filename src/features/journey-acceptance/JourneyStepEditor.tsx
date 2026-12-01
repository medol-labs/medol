import { useState, type ReactNode } from 'react';
import {
  journeyRowOutput, resolveJourneyPath,
  type JourneyBinding, type JourneyBody, type JourneyCatalog, type JourneyFlow, type JourneyParameter,
  type JourneyRow, type JourneyScalar, type JourneyValue
} from '../../contracts/journeyAcceptance';

type Output = { step: string; label: string; value: JourneyValue };
type Scope = { parameters: JourneyBody['parameters']; outputs: Output[]; item?: JourneyValue };
type Phase = 'given' | 'when' | 'then' | 'each';
type StepProps = {
  rows: JourneyRow[]; onChange: (rows: JourneyRow[]) => void; scope: Scope;
  catalog: JourneyCatalog; flows: JourneyFlow[]; phase: Phase; disabled: boolean;
};

export function clientJourneyId(prefix: string) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return prefix + '-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

const rowLabels = {
  prepare: 'Preparation', command: 'Command', observe: 'Read model', compare: 'Compare values', foreach: 'For each member'
};

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="journey-field"><span>{label}</span>{children}</label>;
}

export function LiteralInput({ type, value, onChange, options }: {
  type?: string; options?: JourneyScalar[]; value: JourneyScalar | undefined; onChange: (value: JourneyScalar | undefined) => void;
}) {
  if (options?.length) {
    const index = options.findIndex(option => option === value);
    return <select aria-label={type ?? 'Literal value'} value={index < 0 ? '' : index}
      onChange={e => onChange(e.target.value === '' ? undefined : options[Number(e.target.value)])}>
      <option value="">Choose…</option>
      {options.map((option, i) => <option key={i} value={i}>{String(option)}</option>)}
    </select>;
  }
  if (type === 'Boolean') return <select aria-label="Boolean value" value={value == null ? '' : String(value)}
    onChange={e => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}>
    <option value="">Choose…</option><option value="true">True</option><option value="false">False</option>
  </select>;
  const numeric = type === 'Int' || type === 'Number';
  return <input aria-label={type ?? 'Literal value'} type={numeric ? 'number' : 'text'}
    step={type === 'Number' ? 'any' : numeric ? 1 : undefined} value={value == null ? '' : String(value)}
    onChange={e => onChange(numeric
      ? e.target.value === '' || !Number.isFinite(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber
      : e.target.value)} />;
}

function paths(value: JourneyValue, allowed: (value: JourneyValue) => boolean, path: string[] = []): string[][] {
  return [
    ...(allowed(value) ? [path] : []),
    ...Object.entries(value.fields ?? {}).flatMap(([name, field]) => paths(field, allowed, [...path, name]))
  ];
}

const sourceOf = (value?: JourneyBinding) => !value ? '' : 'literal' in value
  ? value.literal === null ? 'null' : 'literal'
  : 'parameter' in value ? 'parameter' : 'output' in value ? 'output' : 'item';

function ValuePicker({ label, value, onChange, scope, expected, literalsOnly = false }: {
  label: string; value?: JourneyBinding; onChange: (value: JourneyBinding | undefined) => void;
  scope: Scope; expected?: JourneyValue; literalsOnly?: boolean;
}) {
  const collection = Boolean(expected?.items);
  const allowed = (field: JourneyValue) => collection ? Boolean(field.items)
    : Boolean(field.type && !field.items && !field.fields && (!expected?.type || field.type === expected.type));
  const options: { choice: JourneyBinding; label: string }[] = [
    ...Object.entries(scope.parameters).filter(([, p]) => allowed(p)).map(([name]) => ({
      choice: { parameter: name }, label: `Parameter › ${name}`
    })),
    ...literalsOnly ? [] : [
      ...scope.outputs.flatMap(({ step, label, value }) => paths(value, allowed).map(path => ({
        choice: { output: { step, path } }, label: `${label} › ${path.join('.')}`
      }))),
      ...scope.item ? paths(scope.item, allowed).map(path => ({
        choice: { item: path }, label: `Current member › ${path.join('.')}`
      })) : []
    ]
  ];
  const [editingLiteral, setEditingLiteral] = useState(false);
  const source = sourceOf(value) || (editingLiteral && !collection ? 'literal' : '');
  const defaultType = expected?.type ?? (value && 'literal' in value
    ? typeof value.literal === 'boolean' ? 'Boolean' : typeof value.literal === 'number' ? 'Int' : 'String' : 'String');
  const [chosenType, setChosenType] = useState<string>();
  const type = expected?.type ?? chosenType ?? defaultType;
  const selector = source === 'literal' || source === 'null' || !value ? source : JSON.stringify(value);
  const literalValue = value && 'literal' in value ? value.literal : undefined;
  return <div className="journey-binding">
    <Field label={label}>
      <select value={selector} onChange={e => {
        const selected = e.target.value;
        setEditingLiteral(selected === 'literal');
        if (!selected) onChange(undefined);
        else if (selected === 'null') onChange({ literal: null });
        else if (selected === 'literal') onChange({ literal: expected?.options?.[0] ?? (type === 'Boolean' ? false : type === 'Int' || type === 'Number' ? 0 : '') });
        else onChange(options.find(option => JSON.stringify(option.choice) === selected)?.choice);
      }}>
        <option value="">Choose a value…</option>
        {!collection && <option value="literal">Literal</option>}
        {expected?.nullable && <option value="null">Null</option>}
        {options.map(option => <option key={JSON.stringify(option.choice)} value={JSON.stringify(option.choice)}>{option.label}</option>)}
        {selector.startsWith('{') && !options.some(option => JSON.stringify(option.choice) === selector)
          && <option value={selector}>Unavailable reference</option>}
      </select>
    </Field>
    {source === 'literal' && <div className="journey-value">
      {!expected?.type && <select aria-label="Literal type" value={type} onChange={e => {
        const next = e.target.value;
        setChosenType(next);
        onChange({ literal: next === 'Boolean' ? false : next === 'Int' ? 0 : '' });
      }}>{['String', 'Int', 'Boolean'].map(value => <option key={value}>{value}</option>)}</select>}
      <LiteralInput type={type} options={expected?.options} value={literalValue} onChange={literal => {
        setEditingLiteral(true);
        onChange(literal === undefined ? undefined : { literal });
      }} />
    </div>}
  </div>;
}

export function outputsAfter(rows: JourneyRow[], catalog: JourneyCatalog, flows: JourneyFlow[]): Output[] {
  return rows.flatMap((row, index) => {
    const value = journeyRowOutput(row, catalog, flows);
    const label = row.kind === 'prepare' ? flows.find(flow => flow.id === row.flow)?.title
      : row.kind === 'command' ? catalog.commands.find(op => op.id === row.elementId)?.label
        : row.kind === 'observe' ? catalog.observations.find(op => op.id === row.elementId)?.label : '';
    return value ? [{ step: row.id, value, label: `${label ?? rowLabels[row.kind]} (step ${index + 1})` }] : [];
  });
}

const empty: JourneyBinding = { literal: null };
function missing(binding: JourneyBinding, nullable = false) {
  return !nullable && 'literal' in binding && binding.literal === null ? undefined : binding;
}

function inferValue(binding: JourneyBinding, scope: Scope): JourneyValue | undefined {
  if ('parameter' in binding) return Object.hasOwn(scope.parameters, binding.parameter) ? scope.parameters[binding.parameter] : undefined;
  if ('output' in binding) return resolveJourneyPath(scope.outputs.find(output => output.step === binding.output.step)?.value, binding.output.path);
  if ('item' in binding) return resolveJourneyPath(scope.item, binding.item);
  if (binding.literal === null) return undefined;
  return { type: typeof binding.literal === 'number' ? 'Int' : typeof binding.literal === 'boolean' ? 'Boolean' : 'String' };
}

function StepFields({ row, onChange, scope, catalog, flows, disabled }: {
  row: JourneyRow; onChange: (row: JourneyRow) => void; scope: Scope;
  catalog: JourneyCatalog; flows: JourneyFlow[]; disabled: boolean;
}) {
  if (row.kind === 'command' || row.kind === 'prepare') {
    const command = row.kind === 'command';
    const choices = command ? catalog.commands : flows.map(flow => ({
      id: flow.id, label: flow.title, fields: Object.entries(flow.inputs).map(([name, value]) => ({ name, value, required: true }))
    }));
    const selected = command ? row.elementId : row.flow;
    const operation = choices.find(op => op.id === selected);
    return <>
      <Field label={command ? 'Modeled command' : 'Preparation flow'}>
        <select value={selected === 'unselected' ? '' : selected} onChange={e => onChange(command
          ? { ...row, elementId: e.target.value, inputs: {} } : { ...row, flow: e.target.value, inputs: {} })}>
          <option value="" disabled>Choose…</option>
          {choices.map(op => <option key={op.id} value={op.id}>{op.label}</option>)}
          {!operation && selected !== 'unselected' && <option value={selected}>Unavailable selection</option>}
        </select>
      </Field>
      <div className="journey-grid">
        {operation?.fields.filter(field => field.value.type).map(field => <ValuePicker
          key={field.name} label={field.required ? `${field.name} (required)` : field.name} value={row.inputs[field.name]}
          expected={field.value} scope={scope} literalsOnly={!command} onChange={value => {
            const inputs = { ...row.inputs };
            if (value) inputs[field.name] = value;
            else delete inputs[field.name];
            onChange({ ...row, inputs });
          }} />)}
      </div>
    </>;
  }

  if (row.kind === 'observe') {
    const projection = catalog.observations.find(op => op.id === row.elementId);
    const one = 'literal' in row.count && row.count.literal === 1;
    const available = projection?.fields.filter(field => field.filter) ?? [];
    const unchecked = available.find(field => !row.match.some(match => match.field === field.name));
    return <>
      <Field label="Modeled read model">
        <select value={row.elementId === 'unselected' ? '' : row.elementId} onChange={e => onChange({
          id: row.id, kind: 'observe', elementId: e.target.value, count: row.count, match: [], target: row.target, timeoutMs: row.timeoutMs
        })}>
          <option value="" disabled>Choose…</option>
          {catalog.observations.map(op => <option key={op.id} value={op.id}>{op.label}</option>)}
          {!projection && row.elementId !== 'unselected' && <option value={row.elementId}>Unavailable selection</option>}
        </select>
      </Field>
      {row.match.map((match, index) => {
        const replace = (change?: typeof match) => onChange({ ...row, match: change
          ? row.match.map((entry, at) => at === index ? change : entry) : row.match.filter((_, at) => at !== index) });
        return <div className="journey-match" key={index}>
          <Field label="Lookup field"><select value={match.field} onChange={e => replace({ ...match, field: e.target.value, value: empty })}>
            {available.filter(field => field.name === match.field || !row.match.some(entry => entry.field === field.name))
              .map(field => <option key={field.name}>{field.name}</option>)}
          </select></Field>
          <Field label="Operator"><select value={match.operator ?? 'equals'}
            onChange={e => replace({ ...match, operator: e.target.value === 'specified' ? 'specified' : 'equals', value: empty })}>
            <option value="equals">Equals</option><option value="specified">Has a value</option>
          </select></Field>
          <ValuePicker label="Lookup value" value={missing(match.value)} scope={scope} expected={{
            ...(match.operator === 'specified' ? { type: 'Boolean' } : available.find(field => field.name === match.field)?.value),
            nullable: false
          }} onChange={value => replace({ ...match, value: value ?? empty })} />
          {!disabled && <button type="button" onClick={() => replace()}>Remove lookup</button>}
        </div>;
      })}
      {!disabled && <button type="button" disabled={!unchecked} onClick={() => unchecked && onChange({
        ...row, match: [...row.match, { field: unchecked.name, value: empty }]
      })}>Add lookup</button>}
      <div className="journey-grid">
        <ValuePicker label="Expected record count" value={missing(row.count)} scope={scope} expected={{ type: 'Int' }}
          onChange={value => {
            const single = value && 'literal' in value && value.literal === 1;
            onChange({ ...row, count: value ?? empty, fields: single ? row.fields : undefined,
              nonNullFields: single ? row.nonNullFields : undefined });
          }} />
        <ValuePicker label="Logical participant slot (optional)" value={row.target} scope={scope} expected={{ type: 'Int' }}
          onChange={target => onChange({ ...row, target })} />
        <Field label="Wait up to (ms, optional)">
          <input type="number" min="1" value={row.timeoutMs ?? ''}
            onChange={e => onChange({ ...row, timeoutMs: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined })} />
        </Field>
      </div>
      {one && projection && <details>
        <summary>Check fields on the matching record</summary>
        <div className="journey-grid">
          {projection.fields.map(field => <div key={field.name} className="journey-field-check">
            {field.value.type && <ValuePicker label={`${field.name} equals`} value={row.fields?.[field.name]} expected={field.value}
              scope={scope} onChange={value => {
                const fields = { ...row.fields };
                if (value) fields[field.name] = value;
                else delete fields[field.name];
                onChange({ ...row, fields: Object.keys(fields).length ? fields : undefined });
              }} />}
            <label className="journey-check"><input type="checkbox" checked={row.nonNullFields?.includes(field.name) ?? false}
              onChange={e => {
                const names = new Set(row.nonNullFields);
                if (e.target.checked) names.add(field.name);
                else names.delete(field.name);
                onChange({ ...row, nonNullFields: names.size ? [...names] : undefined });
              }} />{field.name} has a value</label>
          </div>)}
        </div>
      </details>}
    </>;
  }

  if (row.kind === 'compare') {
    return <div className="journey-grid">
      <ValuePicker label="Actual value" value={missing(row.left)} scope={scope} expected={inferValue(row.right, scope)}
        onChange={left => onChange({ ...row, left: left ?? empty })} />
      <ValuePicker label="Expected value" value={missing(row.right)} scope={scope} expected={inferValue(row.left, scope)}
        onChange={right => onChange({ ...row, right: right ?? empty })} />
      <label className="journey-check"><input type="checkbox" checked={row.nonNull}
        onChange={e => onChange({ ...row, nonNull: e.target.checked })} />Both values are present</label>
    </div>;
  }

  return <>
    <ValuePicker label="Collection from an earlier step" value={missing(row.items)} expected={{ items: {} }} scope={scope}
      onChange={items => onChange({ ...row, items: items ?? empty })} />
    <JourneyStepEditor phase="each" rows={row.rows}
      onChange={rows => onChange({ ...row, rows: rows.filter(check => check.kind === 'observe' || check.kind === 'compare') })}
      scope={{ ...scope, item: inferValue(row.items, scope)?.items }} catalog={catalog} flows={flows} disabled={disabled} />
  </>;
}

function newRow(kind: JourneyRow['kind']): JourneyRow {
  const id = clientJourneyId('row');
  switch (kind) {
    case 'prepare': return { id, kind, flow: 'unselected', inputs: {} };
    case 'command': return { id, kind, elementId: 'unselected', inputs: {} };
    case 'observe': return { id, kind, elementId: 'unselected', count: { literal: 1 }, match: [] };
    case 'compare': return { id, kind, left: empty, right: empty, operator: 'equals', nonNull: true };
    case 'foreach': return { id, kind, items: empty, rows: [] };
  }
}

const stepKinds = {
  given: ['prepare', 'command', 'observe'], when: ['command'], then: ['observe', 'compare', 'foreach'], each: ['observe', 'compare']
} satisfies Record<Phase, JourneyRow['kind'][]>;

export function JourneyStepEditor({ rows, onChange, scope, catalog, flows, phase, disabled }: StepProps) {
  const move = (from: number, to: number) => {
    const next = [...rows];
    [next[from], next[to]] = [next[to], next[from]];
    onChange(next);
  };
  return <div className="journey-steps">
    {rows.map((row, index) => <fieldset key={row.id} className="journey-step" disabled={disabled}>
      <legend>{index + 1}. {rowLabels[row.kind]}</legend>
      {!disabled && <div className="journey-step-actions">
        <button type="button" disabled={index === 0} onClick={() => move(index, index - 1)}>Move up</button>
        <button type="button" disabled={index === rows.length - 1} onClick={() => move(index, index + 1)}>Move down</button>
        <button type="button" onClick={() => onChange(rows.filter(entry => entry.id !== row.id))}>Remove step</button>
      </div>}
      <StepFields row={row} catalog={catalog} flows={flows} disabled={disabled}
        scope={{ ...scope, outputs: [...scope.outputs, ...outputsAfter(rows.slice(0, index), catalog, flows)] }}
        onChange={next => onChange(rows.map(entry => entry.id === row.id ? next : entry))} />
    </fieldset>)}
    {!disabled && <div className="journey-step-actions">{stepKinds[phase].map(kind => <button type="button" key={kind}
      disabled={disabled || (kind === 'prepare' && !flows.length)} onClick={() => onChange([...rows, newRow(kind)])}>
      Add {rowLabels[kind].toLowerCase()}
    </button>)}</div>}
  </div>;
}

export function ParameterDefinitions({ parameters, onChange }: {
  parameters: JourneyBody['parameters']; onChange: (value: JourneyBody['parameters']) => void;
}) {
  const [name, setName] = useState('');
  const canAdd = /^[A-Za-z][A-Za-z0-9_-]*$/.test(name) && !['prototype', 'constructor'].includes(name) && !Object.hasOwn(parameters, name);
  return <>
    <div className="journey-grid">
      {Object.entries(parameters).map(([key, parameter]) => <div className="journey-field-check" key={key}>
        <Field label={key}><select value={parameter.type}
          onChange={e => onChange({ ...parameters, [key]: { type: e.target.value as JourneyParameter['type'] } })}>
          {['String', 'UUID', 'Int', 'Boolean'].map(type => <option key={type}>{type}</option>)}
        </select></Field>
        {parameter.type === 'Int' && (['minimum', 'maximum'] as const).map(bound => <Field key={bound} label={bound}>
          <input type="number" value={parameter[bound] ?? ''} onChange={e => onChange({
            ...parameters, [key]: { ...parameter, [bound]: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined }
          })} />
        </Field>)}
        <button type="button" onClick={() => {
          const next = { ...parameters };
          delete next[key];
          onChange(next);
        }}>Remove parameter</button>
      </div>)}
    </div>
    <div className="journey-row">
      <Field label="New parameter name"><input value={name} onChange={e => setName(e.target.value)} /></Field>
      <button type="button" disabled={!canAdd} onClick={() => {
        onChange({ ...parameters, [name]: { type: 'String' } });
        setName('');
      }}>Add parameter</button>
    </div>
  </>;
}
