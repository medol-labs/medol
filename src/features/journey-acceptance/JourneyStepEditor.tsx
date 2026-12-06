import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { humanize } from '../../lib/name';
import { initialLookup, suggestedInputs } from './journeyAuthoring';
import {
  journeyRowOutput, resolveJourneyPath,
  type JourneyBinding, type JourneyBody, type JourneyCatalog, type JourneyField, type JourneyFlow, type JourneyParameter,
  type JourneyRow, type JourneyScalar, type JourneyValue
} from '../../contracts/journeyAcceptance';

type Output = { step: string; label: string; value: JourneyValue };
type Scope = { parameters: JourneyBody['parameters']; outputs: Output[]; item?: JourneyValue };
type Phase = 'given' | 'when' | 'then' | 'each';
type StepProps = {
  rows: JourneyRow[]; onChange: (rows: JourneyRow[]) => void; scope: Scope;
  catalog: JourneyCatalog; flows: JourneyFlow[]; phase: Phase; disabled: boolean; preferredObservations?: string[]; rowError?: { id: string; message: string };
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

export function LiteralInput({ type, value, onChange, options, minimum, maximum }: {
  type?: string; options?: JourneyScalar[]; minimum?: number; maximum?: number; value: JourneyScalar | undefined; onChange: (value: JourneyScalar | undefined) => void;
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
    min={minimum} max={maximum} step={type === 'Number' ? 'any' : numeric ? 1 : undefined} value={value == null ? '' : String(value)}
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
  const rangeFits = (value: JourneyParameter) =>
    (expected?.minimum === undefined || (value.minimum ?? -Infinity) >= expected.minimum) &&
    (expected?.maximum === undefined || (value.maximum ?? Infinity) <= expected.maximum);
  const options: { choice: JourneyBinding; label: string }[] = [
    ...Object.entries(scope.parameters).filter(([, p]) => allowed(p) && rangeFits(p)).map(([name]) => ({
      choice: { parameter: name }, label: `Parameter › ${humanize(name)}`
    })),
    ...literalsOnly ? [] : [
      ...scope.outputs.flatMap(({ step, label, value }) => paths(value, allowed).map(path => ({
        choice: { output: { step, path } }, label: `${label} › ${path.map(humanize).join(' › ')}`
      }))),
      ...scope.item ? paths(scope.item, allowed).map(path => ({
        choice: { item: path }, label: `Current member › ${path.map(humanize).join(' › ')}`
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
        else if (selected === 'literal') onChange({ literal: expected?.options?.[0] ?? (type === 'Boolean' ? false : type === 'Int' || type === 'Number' ? expected?.minimum ?? Math.min(0, expected?.maximum ?? 0) : '') });
        else onChange(options.find(option => JSON.stringify(option.choice) === selected)?.choice);
      }}>
        <option value="">Choose a value…</option>
        {!collection && <option value="literal">Enter a fixed value</option>}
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
      <LiteralInput type={type} options={expected?.options} minimum={expected?.minimum} maximum={expected?.maximum} value={literalValue} onChange={literal => {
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

function StepFields({ row, onChange, scope, catalog, flows, disabled, rowError }: {
  row: JourneyRow; onChange: (row: JourneyRow) => void; scope: Scope;
  catalog: JourneyCatalog; flows: JourneyFlow[]; disabled: boolean; rowError?: { id: string; message: string };
}) {
  if (row.kind === 'command' || row.kind === 'prepare') {
    const command = row.kind === 'command';
    const choices = command ? catalog.commands : flows.map(flow => ({
      id: flow.id, label: flow.title, fields: Object.entries(flow.inputs).map(([name, value]) => ({ name, value, required: true }))
    }));
    const selected = command ? row.elementId : row.flow;
    const operation = choices.find(op => op.id === selected);
    return <>
      <Field label={command ? 'Business action' : 'Preparation flow'}>
        <select value={selected === 'unselected' ? '' : selected} onChange={e => onChange(command
          ? { ...row, elementId: e.target.value, inputs: suggestedInputs(choices.find(op => op.id === e.target.value)?.fields ?? [], scope) }
          : { ...row, flow: e.target.value, inputs: suggestedInputs(choices.find(op => op.id === e.target.value)?.fields ?? [], scope, true) })}>
          <option value="" disabled>Choose…</option>
          {choices.map(op => <option key={op.id} value={op.id}>{op.label}</option>)}
          {!operation && selected !== 'unselected' && <option value={selected}>Unavailable selection</option>}
        </select>
      </Field>
      <div className="journey-grid">
        {operation?.fields.filter(field => field.value.type).map(field => <ValuePicker
          key={field.name} label={field.required ? `${humanize(field.name)} (required)` : humanize(field.name)} value={row.inputs[field.name]}
          expected={field.value} scope={scope} literalsOnly={!command} onChange={value => {
            const inputs = { ...row.inputs };
            if (value) inputs[field.name] = value;
            else delete inputs[field.name];
            onChange({ ...row, inputs });
          }} />)}
      </div>
      {row.kind === 'command' && <details open={row.target !== undefined || undefined}>
        <summary>Participant target</summary>
        <ValuePicker label="Participant to run this action (optional)" value={row.target} scope={scope} expected={{ type: 'Int' }}
          onChange={target => onChange({ ...row, target })} />
      </details>}
    </>;
  }

  if (row.kind === 'observe') {
    const projection = catalog.observations.find(op => op.id === row.elementId);
    const one = 'literal' in row.count && row.count.literal === 1;
    const available = projection?.fields.filter(field => field.filter) ?? [];
    const unchecked = available.find(field => !row.match.some(match => match.field === field.name));
    return <>
      <Field label="Business result">
        <select value={row.elementId === 'unselected' ? '' : row.elementId} onChange={e => onChange({
          id: row.id, kind: 'observe', elementId: e.target.value, count: row.count, match: initialLookup(catalog.observations.find(op => op.id === e.target.value)?.fields ?? [], scope), target: row.target, timeoutMs: row.timeoutMs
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
          <Field label="Identify records by"><select value={match.field} onChange={e => replace({ ...match, field: e.target.value, value: empty })}>
            {available.filter(field => field.name === match.field || !row.match.some(entry => entry.field === field.name))
              .map(field => <option key={field.name} value={field.name}>{humanize(field.name)}</option>)}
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
        <ValuePicker label="Expected record count" value={missing(row.count)} scope={scope} expected={{ type: 'Int', minimum: 0 }}
          onChange={value => {
            const single = value && 'literal' in value && value.literal === 1;
            onChange({ ...row, count: value ?? empty, fields: single ? row.fields : undefined,
              nonNullFields: single ? row.nonNullFields : undefined });
          }} />
      </div>
      <details open={row.target !== undefined || row.timeoutMs !== undefined || undefined}>
        <summary>Timing and participant</summary>
        <div className="journey-grid">
        <ValuePicker label="Participant to check (optional)" value={row.target} scope={scope} expected={{ type: 'Int' }}
          onChange={target => onChange({ ...row, target })} />
        <Field label="Wait up to (seconds, optional)">
          <input type="number" min="0.001" step="any" value={row.timeoutMs === undefined ? '' : row.timeoutMs / 1000}
            onChange={e => onChange({ ...row, timeoutMs: Number.isFinite(e.target.valueAsNumber) ? Math.round(e.target.valueAsNumber * 1000) : undefined })} />
        </Field>
        </div>
      </details>
      {one && projection && <details>
        <summary>Check fields on the matching record</summary>
        <div className="journey-grid">
          {projection.fields.map(field => <div key={field.name} className="journey-field-check">
            {field.value.type && <ValuePicker label={`${humanize(field.name)} equals`} value={row.fields?.[field.name]} expected={field.value}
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
              }} />{humanize(field.name)} has a value</label>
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
      scope={{ ...scope, item: inferValue(row.items, scope)?.items }} catalog={catalog} flows={flows} disabled={disabled} rowError={rowError} />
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

export function JourneyStepEditor({ rows, onChange, scope, catalog, flows, phase, disabled, preferredObservations, rowError }: StepProps) {
  const [opened, setOpened] = useState<string | null>();
  const [adding, setAdding] = useState(false);
  const containsError = (row: JourneyRow): boolean =>
    !!rowError && (row.id === rowError.id || (row.kind === 'foreach' && row.rows.some(containsError)));
  const move = (from: number, to: number) => {
    const next = [...rows];
    [next[from], next[to]] = [next[to], next[from]];
    onChange(next);
  };
  return <div className="journey-steps">
    {rows.map((row, index) => {
      const expanded = containsError(row) || (opened === undefined ? index === 0 : opened === row.id);
      const operation = row.kind === 'command' ? catalog.commands.find(entry => entry.id === row.elementId)?.label
        : row.kind === 'observe' ? catalog.observations.find(entry => entry.id === row.elementId)?.label
          : row.kind === 'prepare' ? flows.find(entry => entry.id === row.flow)?.title : undefined;
      return <section key={row.id} id={`journey-step-${row.id}`} className="journey-step"
        aria-invalid={rowError?.id === row.id || undefined}>
        <button type="button" className="journey-step-toggle" aria-expanded={expanded}
          aria-controls={`journey-details-${row.id}`} onClick={() => setOpened(expanded ? null : row.id)}>
          {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          <strong>{index + 1}. {operation ?? rowLabels[row.kind]}</strong>
          {operation && <span>{rowLabels[row.kind]}</span>}
        </button>
        <fieldset id={`journey-details-${row.id}`} hidden={!expanded} className="journey-step-details" disabled={disabled}>
          <StepFields rowError={rowError} row={row} catalog={catalog} flows={flows} disabled={disabled}
            scope={{ ...scope, outputs: [...scope.outputs, ...outputsAfter(rows.slice(0, index), catalog, flows)] }}
            onChange={next => onChange(rows.map(entry => entry.id === row.id ? next : entry))} />
          {!disabled && <div className="journey-step-actions">
            <button type="button" disabled={index === 0} onClick={() => move(index, index - 1)}>Move up</button>
            <button type="button" disabled={index === rows.length - 1} onClick={() => move(index, index + 1)}>Move down</button>
            <button type="button" onClick={() => {
              setOpened(undefined);
              onChange(rows.filter(entry => entry.id !== row.id));
            }}>Remove step</button>
          </div>}
        </fieldset>
        {rowError?.id === row.id && <p className="journey-error" role="alert">{rowError.message}</p>}
      </section>;
    })}
    {!disabled && (adding || !rows.length ? <GuidedStepPicker phase={phase} catalog={catalog} flows={flows}
      preferredObservations={preferredObservations}
      scope={{ ...scope, outputs: [...scope.outputs, ...outputsAfter(rows, catalog, flows)] }}
      onAdd={row => {
        setOpened(row.id);
        setAdding(false);
        onChange([...rows, row]);
      }} onCancel={rows.length ? () => setAdding(false) : undefined} /> :
      <button type="button" className="journey-add-step" onClick={() => setAdding(true)}>Add another step</button>)}

  </div>;
}

function GuidedStepPicker({ phase, catalog, flows, scope, preferredObservations, onAdd, onCancel }: {
  phase: Phase; catalog: JourneyCatalog; flows: JourneyFlow[]; scope: Scope;
  preferredObservations?: string[]; onAdd: (row: JourneyRow) => void; onCancel?: () => void;
}) {
  const [kind, setKind] = useState<JourneyRow['kind']>(phase === 'when' ? 'command' : phase === 'given' && flows.length ? 'prepare' : 'observe');
  const [selection, setSelection] = useState('');
  const [cardinality, setCardinality] = useState('');
  const [expectedField, setExpectedField] = useState('');
  const [expectedValue, setExpectedValue] = useState<JourneyScalar>();
  const [timeout, setTimeoutSeconds] = useState<number>();
  const [countValue, setCountValue] = useState<number>();
  const available = stepKinds[phase].filter(candidate => candidate !== 'prepare' || flows.length > 0);
  const chosenKind = available.includes(kind) ? kind : available[0];
  const related = new Set(preferredObservations);
  const choices: { id: string; label: string; fields: JourneyField[] }[] = chosenKind === 'prepare' ? flows.map(flow => ({ id: flow.id, label: flow.title,
    fields: Object.entries(flow.inputs).map(([name, value]) => ({ name, value, required: true })) }))
    : chosenKind === 'command' ? catalog.commands : chosenKind === 'observe' ? catalog.observations : [];
  const chosen = choices.find(op => op.id === selection);
  const expectation = chosen?.fields.find(field => field.name === expectedField);
  const needsPick = ['prepare', 'command', 'observe'].includes(chosenKind);

  function add() {
    const row = newRow(chosenKind);
    if (row.kind === 'observe' && chosen) {
      const count = cardinality === 'missing' ? 0 : cardinality === 'count' ? countValue ?? null : 1;
      onAdd({ ...row, elementId: chosen.id, count: { literal: count }, match: initialLookup(chosen.fields, scope),
        ...(cardinality === 'value' && expectation && expectedValue !== undefined && {
          fields: { [expectation.name]: { literal: expectedValue } }
        }), ...(timeout !== undefined && { timeoutMs: Math.round(timeout * 1000) }) });
    } else if (row.kind === 'command' && chosen) {
      onAdd({ ...row, elementId: chosen.id, inputs: suggestedInputs(chosen.fields, scope) });
    } else if (row.kind === 'prepare' && chosen) {
      onAdd({ ...row, flow: chosen.id, inputs: suggestedInputs(chosen.fields, scope, true) });
    } else if (!needsPick) onAdd(row);
    setSelection('');
    setCardinality('');
    setExpectedField('');
    setExpectedValue(undefined);
    setTimeoutSeconds(undefined);
    setCountValue(undefined);
  }

  const picks = (subset: typeof choices) => subset.map(op => <option key={op.id} value={op.id}>{op.label}</option>);
  return <div className="journey-guided-picker">
    {available.length > 1 && <Field label="Add a step">
      <select value={chosenKind} onChange={event => {
        const next = available.find(candidate => candidate === event.target.value);
        if (next) setKind(next);
        setSelection('');
        setCardinality('');
      }}>{available.map(candidate => <option key={candidate} value={candidate}>{rowLabels[candidate]}</option>)}</select>
    </Field>}
    {needsPick && <Field label={chosenKind === 'observe' ? 'Business result' : chosenKind === 'prepare' ? 'Preparation flow' : 'Business action'}>
      <select value={selection} onChange={event => {
        setSelection(event.target.value);
        setExpectedField('');
        setExpectedValue(undefined);
      }}>
        <option value="">Choose…</option>
        {chosenKind === 'observe' && choices.some(op => related.has(op.id)) ? <>
          <optgroup label="Connected to the selected actions">{picks(choices.filter(op => related.has(op.id)))}</optgroup>
          <optgroup label="Other business results">{picks(choices.filter(op => !related.has(op.id)))}</optgroup>
        </> : picks(choices)}
      </select>
    </Field>}
    {chosenKind === 'observe' && <Field label="What must be true?">
      <select value={cardinality} onChange={event => setCardinality(event.target.value)}>
        <option value="">Choose…</option>
        <option value="one">Exactly one matching record</option>
        <option value="missing">No matching records</option>
        <option value="count">A specific number of matching records</option>
        <option value="value">One matching record with an expected field value</option>
      </select>
    </Field>}
    {chosenKind === 'observe' && chosen && cardinality === 'count' && <Field label="Expected number">
      <input type="number" min="0" step="1" value={countValue ?? ''}
        onChange={event => setCountValue(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)} />
    </Field>}
    {chosenKind === 'observe' && chosen && cardinality === 'value' && <>
      <Field label="Field to check"><select value={expectedField} onChange={event => {
        setExpectedField(event.target.value);
        setExpectedValue(undefined);
      }}>
        <option value="">Choose…</option>
        {chosen.fields.filter(field => field.value.type).map(field =>
          <option key={field.name} value={field.name}>{humanize(field.name)}</option>)}
      </select></Field>
      {expectation && <Field label="Expected value"><LiteralInput type={expectation.value.type}
        options={expectation.value.options} value={expectedValue} onChange={setExpectedValue} /></Field>}
    </>}
    {chosenKind === 'observe' && chosen && cardinality && <Field label="Wait up to (seconds, optional)">
      <input type="number" min="0.001" step="any" value={timeout ?? ''}
        onChange={event => setTimeoutSeconds(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined)} />
    </Field>}
    <button type="button" className="journey-primary" onClick={add}
      disabled={(needsPick && !chosen) || (chosenKind === 'observe' && (!cardinality
        || (cardinality === 'count' && (!Number.isInteger(countValue) || (countValue ?? -1) < 0 || (countValue ?? 0) > 2147483647))
        || (cardinality === 'value' && (!expectation || expectedValue === undefined))
        || (timeout !== undefined && timeout < 0.001)))}>Add step</button>
    {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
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
