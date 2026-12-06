import { useEffect, useState, type ChangeEvent } from 'react';
import { Link } from '@tanstack/react-router';
import {
  caseKey, preparationCatalogSchema, setKey,
  type JourneyBody, type JourneyCatalog, type JourneyDraft,
  type JourneyHistory, type JourneyParameterSet, type JourneyRow, type JourneyScalar
} from '../../contracts/journeyAcceptance';
import type { ModelingWorkspaceVersionSummary } from '../../contracts/modelingWorkspace';
import { clientJourneyId, Field, JourneyStepEditor, LiteralInput, outputsAfter, ParameterDefinitions } from './JourneyStepEditor';
import './journeyAcceptance.css';

type Records = { workspaceName: string; versions: ModelingWorkspaceVersionSummary[];
  drafts: (JourneyDraft & { submitted: boolean })[]; history: JourneyHistory[]; parameterSets: JourneyParameterSet[] };
const phases = ['given', 'when', 'then'] as const;
const snapshotLabel = (version: ModelingWorkspaceVersionSummary) =>
  `v${version.versionNo}${version.release?.label ? ` · ${version.release.label}` : ''}${version.message ? ` · ${version.message}` : ''}`;
const newDraft = (versionId: string, preparation: JourneyDraft['preparation']): JourneyDraft => ({
  id: clientJourneyId('journey'), versionId, revision: 0, preparation,
  body: { title: '', intent: '', given: [], when: [], then: [], parameters: {} }
});

export function JourneyAcceptanceWorkspace({ workspaceId }: { workspaceId: string }) {
  const [records, setRecords] = useState<Records>();
  const [draft, setDraft] = useState<JourneyDraft>();
  const [catalog, setCatalog] = useState<{ versionId: string; data: JourneyCatalog }>();
  const [dirty, setDirty] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [tab, setTab] = useState<'author' | 'export'>('author');
  const api = '/api/modeling/journeys?' + new URLSearchParams({ workspaceId }).toString();
  const versionId = draft?.versionId;

  useEffect(() => {
    const ctrl = new AbortController();
    read<Records>(api, { signal: ctrl.signal }).then(setRecords).catch(error => {
      if (!ctrl.signal.aborted) setError(error.message);
    });
    return () => ctrl.abort();
  }, [api, refresh]);

  useEffect(() => {
    if (!versionId) return;
    const ctrl = new AbortController();
    read<{ catalog: JourneyCatalog }>(api + '&' + new URLSearchParams({ versionId }), { signal: ctrl.signal })
      .then(({ catalog }) => setCatalog({ versionId, data: catalog }))
      .catch(error => { if (!ctrl.signal.aborted) setError(error.message); });
    return () => ctrl.abort();
  }, [api, versionId]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function select(next: JourneyDraft) {
    if (dirty && !window.confirm('Discard unsaved changes to this draft?')) return;
    setDraft(next);
    setDirty(next.revision === 0);
    setError('');
    setNotice('');
    setTab('author');
  }

  function change(next: JourneyDraft) {
    setDraft(next);
    setDirty(true);
    setNotice('');
  }

  function changeBody(body: JourneyBody) {
    if (draft) change({ ...draft, body });
  }

  async function post(action: Record<string, unknown>, message: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await read<unknown>(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action) });
      if (action.action === 'save' || action.action === 'submit') setDraft(result as JourneyDraft);
      if (action.action === 'approve' && draft) setDraft({ ...draft, revision: draft.revision + 1 });
      if (action.action !== 'parameter-set') setDirty(false);
      setRefresh(n => n + 1);
      setNotice(message);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save the journey.');
    } finally {
      setBusy(false);
    }
  }

  async function importPreparation(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !draft) return;
    setBusy(true);
    try {
      const preparation = preparationCatalogSchema.parse(JSON.parse(await file.text()));
      change({ ...draft, preparation });
      setError('');
    } catch {
      setError('This file does not contain a supported preparation catalog. Check its flow IDs and input/output types.');
    } finally {
      setBusy(false);
    }
  }

  const saved = records?.drafts.find(row => row.id === draft?.id && row.revision === draft.revision);
  const activeCatalog = catalog && catalog.versionId === versionId ? catalog.data : undefined;
  // The server returns a review status alongside a draft. Send only the editable fields back.
  const save = () => draft && post({ action: 'save', draft: {
    id: draft.id, revision: draft.revision, versionId: draft.versionId, body: draft.body, preparation: draft.preparation
  } }, 'Draft saved.');
  return <main className="journey-workspace">
    <header className="journey-header">
      <div>
        <Link to="/" onClick={event => {
          if (dirty && !window.confirm('Discard unsaved changes to this draft?')) event.preventDefault();
        }}>← Modeling workspace</Link>
        <h1>Journey Acceptance</h1>
        {records && <p>{records.workspaceName}</p>}
      </div>
      <nav className="journey-row" aria-label="Journey acceptance views">
        <button type="button" aria-pressed={tab === 'author'} onClick={() => setTab('author')}>Author & review</button>
        <button type="button" aria-pressed={tab === 'export'} disabled={!records || busy}
          onClick={() => { setTab('export'); setError(''); setNotice(''); }}>Approved versions & export</button>
      </nav>
    </header>
    {error && <p className="journey-error" role="alert">{error}</p>}
    {notice && <p className="journey-notice" role="status">{notice}</p>}
    {!records && !error && <p>Loading workspace…</p>}
    {records && tab === 'export' && <JourneyExports records={records} workspaceId={workspaceId} api={api} busy={busy}
      onSaveSet={set => post({ action: 'parameter-set', set }, 'Parameter set version saved.')} />}
    {records && tab === 'author' && <div className="journey-layout">
      <aside className="journey-list" aria-label="Journey cases">
        <h2>Cases</h2>
        <button type="button" disabled={busy || !records.versions.length}
          onClick={() => select(newDraft(versionId ?? records.versions[0].id, draft?.preparation ?? { schemaVersion: 1, flows: [] }))}>
          New case
        </button>
        {draft?.revision === 0 && <span>Unsaved case</span>}
        {records.drafts.map(row => <button type="button" key={row.id} disabled={busy}
          aria-pressed={row.id === draft?.id} onClick={() => select(row)}>
          {row.body.title || 'Untitled case'} {row.submitted ? '· In review' : ''}
        </button>)}
      </aside>
      {!draft && <p>{records.versions.length ? 'Select a case or create a new one.' : 'Save a model version in the modeling workspace first.'}</p>}
      {draft && <section className="journey-content">
        <fieldset disabled={busy} className="journey-author">
          <div className="journey-grid">
            {activeCatalog && !draft.revision && !draft.body.when.length && <Field label="Start from modeled command">
              <select value="" onChange={e => {
                const op = activeCatalog.commands.find(row => row.id === e.target.value);
                if (!op) return;
                changeBody({ ...draft.body, title: draft.body.title || op.label,
                  when: [{ id: clientJourneyId('command'), kind: 'command', elementId: op.id, inputs: {} }] });
              }}>
                <option value="">Choose command…</option>
                {activeCatalog.commands.map(op => <option key={op.id} value={op.id}>{op.label}</option>)}
              </select>
            </Field>}
            <Field label="Case title"><input value={draft.body.title} maxLength={160}
              onChange={e => changeBody({ ...draft.body, title: e.target.value })} /></Field>
            <Field label="Model version"><select value={draft.versionId}
              onChange={e => { setError(''); change({ ...draft, versionId: e.target.value }); }}>
              {records.versions.map(version => <option value={version.id} key={version.id}>{snapshotLabel(version)}</option>)}
            </select></Field>
          </div>
          <Field label="Acceptance intent"><textarea value={draft.body.intent} maxLength={10000} rows={3}
            onChange={e => changeBody({ ...draft.body, intent: e.target.value })} /></Field>
          <details>
            <summary>Parameters & preparation catalog</summary>
            <ParameterDefinitions parameters={draft.body.parameters}
              onChange={parameters => changeBody({ ...draft.body, parameters })} />
            <Field label={`Import preparation catalog (${draft.preparation.flows.length} available flows)`}>
              <input type="file" accept=".json,application/json" onChange={importPreparation} />
            </Field>
          </details>
          {activeCatalog && <JourneyPhases body={draft.body} catalog={activeCatalog} flows={draft.preparation.flows}
            disabled={busy} onChange={changeBody} />}
          <div className="journey-row journey-review">
            <button type="button" disabled={!dirty} onClick={save}>Save draft</button>
            {!saved?.submitted && <button type="button" disabled={dirty || !saved || !activeCatalog}
              onClick={() => post({ action: 'submit', id: draft.id, revision: draft.revision }, 'Validated and submitted for review.')}>
              Validate & submit
            </button>}
            {saved?.submitted && !dirty && <>
              <Field label="Reviewer name"><input value={reviewer} onChange={e => setReviewer(e.target.value)} maxLength={160} /></Field>
              <button type="button" disabled={!reviewer.trim()} onClick={() =>
                post({ action: 'approve', id: draft.id, revision: draft.revision, reviewer }, 'Case version approved.')}>
                Approve saved revision
              </button>
            </>}
          </div>
        </fieldset>
      </section>}
    </div>}
  </main>;
}

function JourneyPhases({ body, catalog, flows, disabled, onChange }: {
  body: JourneyBody; catalog: JourneyCatalog; flows: JourneyDraft['preparation']['flows'];
  disabled: boolean; onChange: (body: JourneyBody) => void;
}) {
  return phases.map((phase, index) => {
    const scope = { parameters: body.parameters, outputs: phases.slice(0, index)
      .flatMap(previous => outputsAfter(body[previous], catalog, flows)) };
    return <section key={phase} className="journey-phase">
      <h2>{phase === 'given' ? 'Given' : phase === 'when' ? 'When' : 'Then'}</h2>
      <JourneyStepEditor phase={phase} rows={body[phase]} catalog={catalog} flows={flows}
        scope={scope} disabled={disabled} onChange={(rows: JourneyRow[]) => onChange({ ...body, [phase]: rows })} />
    </section>;
  });
}

async function read<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Journey acceptance request failed.');
  return data as T;
}

function JourneyExports({ records, workspaceId, api, busy, onSaveSet }: {
  records: Records; workspaceId: string; api: string; busy: boolean;
  onSaveSet: (set: Omit<JourneyParameterSet, 'version'>) => void;
}) {
  const [versionId, setVersionId] = useState(records.history[0]?.model.versionId ?? records.versions[0]?.id ?? '');
  const [cases, setCases] = useState<string[]>([]);
  const [sets, setSets] = useState<string[]>([]);
  const [parameterCase, setParameterCase] = useState('');
  const [viewCase, setViewCase] = useState('');
  const eligible = records.history.filter(entry => entry.model.versionId === versionId);
  const approved = eligible.find(entry => caseKey(entry.item) === parameterCase)?.item;
  const query = new URLSearchParams({ versionId, export: '1' });
  for (const item of cases) query.append('case', item);
  for (const item of sets) query.append('set', item);
  return <section className="journey-export">
    <h2>Approved cases</h2>
    <Field label="Model version"><select value={versionId} onChange={e => {
      setVersionId(e.target.value);
      setCases([]);
      setSets([]);
      setParameterCase('');
      setViewCase('');
    }}>{records.versions.map(version => <option value={version.id} key={version.id}>{snapshotLabel(version)}</option>)}</select></Field>
    {!eligible.length && <p>No approved cases for this model version.</p>}
    {eligible.map(entry => {
      const { item } = entry;
      const key = caseKey(item);
      const chosen = cases.includes(key);
      return <details className="journey-approved" open={chosen || undefined} key={key}>
        <summary>{item.title} · case v{item.version}</summary>
        <p>{item.intent}</p>
        <p>Reviewed by {item.approval.reviewer} · <time dateTime={item.approval.reviewedAt}>
          {new Date(item.approval.reviewedAt).toLocaleString()}
        </time></p>
        <button type="button" aria-expanded={viewCase === key} onClick={() => setViewCase(viewCase === key ? '' : key)}>
          {viewCase === key ? 'Hide reviewed steps' : 'View reviewed steps'}
        </button>
        {viewCase === key && <ReviewedSteps entry={entry} api={api} />}
        <label className="journey-check"><input type="checkbox" checked={chosen} onChange={e => {
          setCases(e.target.checked ? [...cases, key] : cases.filter(id => id !== key));
          if (!e.target.checked) setSets(sets.filter(id => !id.startsWith(key + '/')));
        }} />Include this case version</label>
        {records.parameterSets.filter(set => set.caseId === item.id && set.caseVersion === item.version).map(set => {
          const id = setKey(set);
          return <label key={id} className="journey-check"><input type="checkbox" disabled={!chosen} checked={sets.includes(id)}
            onChange={e => setSets(e.target.checked ? [...sets, id] : sets.filter(key => key !== id))} />{set.id} · set v{set.version}</label>;
        })}
      </details>;
    })}
    <div className="journey-row">
      {cases.length > 0 && <a className="journey-button" href={api + '&' + query}>Download journey-cases.json</a>}
      {versionId && <a className="journey-button"
        href={'/api/modeling/codegen-model?' + new URLSearchParams({ workspaceId, versionId })}>Download matching codegen-model.json</a>}
    </div>
    {eligible.some(({ item }) => Object.keys(item.parameters).length > 0) && <>
      <h2>Parameter sets</h2>
      <Field label="Approved case version"><select value={parameterCase} onChange={e => setParameterCase(e.target.value)}>
        <option value="">Choose…</option>
        {eligible.filter(({ item }) => Object.keys(item.parameters).length > 0).map(({ item }) =>
          <option key={caseKey(item)} value={caseKey(item)}>{item.title} · case v{item.version}</option>)}
      </select></Field>
      {approved && <ParameterSetEditor key={caseKey(approved)} item={approved} busy={busy} onSave={onSaveSet} />}
    </>}
  </section>;
}

function ReviewedSteps({ entry, api }: { entry: JourneyHistory; api: string }) {
  const [catalog, setCatalog] = useState<JourneyCatalog>();
  const [error, setError] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    read<{ catalog: JourneyCatalog }>(api + '&' + new URLSearchParams({ versionId: entry.model.versionId }), { signal: ctrl.signal })
      .then(({ catalog }) => setCatalog(catalog))
      .catch(error => { if (!ctrl.signal.aborted) setError(error.message); });
    return () => ctrl.abort();
  }, [entry.model.versionId, api]);
  if (error) return <p className="journey-error" role="alert">{error}</p>;
  if (!catalog) return <p>Loading reviewed steps…</p>;
  return <div className="journey-reviewed-steps">
    <JourneyPhases body={entry.item} catalog={catalog} flows={entry.preparation.flows} disabled onChange={() => {}} />
  </div>;
}

function ParameterSetEditor({ item, busy, onSave }: {
  item: JourneyHistory['item']; busy: boolean; onSave: (set: Omit<JourneyParameterSet, 'version'>) => void;
}) {
  const [name, setName] = useState('');
  const [values, setValues] = useState<Record<string, JourneyScalar>>({});
  return <fieldset className="journey-grid" disabled={busy}>
    <Field label="Parameter set ID"><input value={name} onChange={e => setName(e.target.value)} /></Field>
    {Object.entries(item.parameters).map(([name, parameter]) => <Field key={name} label={name}>
      <LiteralInput type={parameter.type} value={values[name]} onChange={value => {
        const next = { ...values };
        if (value === undefined) delete next[name];
        else next[name] = value;
        setValues(next);
      }} />
    </Field>)}
    <div className="journey-row"><button type="button"
      disabled={!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(name) || Object.keys(item.parameters).length !== Object.keys(values).length}
      onClick={() => onSave({ id: name, caseId: item.id, caseVersion: item.version, values })}>
      Save new set version
    </button></div>
  </fieldset>;
}
