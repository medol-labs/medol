import { useEffect, useState, type ChangeEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Download, Plus, Search } from 'lucide-react';
import {
  caseKey, preparationCatalogSchema, setKey,
  type JourneyBody, type JourneyCatalog, type JourneyDraft,
  type JourneyHistory, type JourneyModel, type JourneyParameterSet, type JourneyRow, type JourneyScalar
} from '../../contracts/journeyAcceptance';
import type { ModelingWorkspaceVersionSummary } from '../../contracts/modelingWorkspace';
import { clientJourneyId, Field, JourneyStepEditor, LiteralInput, outputsAfter, ParameterDefinitions } from './JourneyStepEditor';
import { JourneyBusinessSummary, JourneyChangeSummary, sameContent } from './JourneyBusinessSummary';
import './journeyAcceptance.css';

type Records = { workspaceName: string; headVersionId?: string; reviewer: string | null; requiresVerifiedReviews: boolean; versions: ModelingWorkspaceVersionSummary[];
  preparationCatalog?: JourneyDraft['preparation']; drafts: (JourneyDraft & { submitted: boolean })[]; history: JourneyHistory[]; parameterSets: JourneyParameterSet[] };
const phases = ['given', 'when', 'then'] as const;
type Phase = typeof phases[number];
const phaseDescriptions: Record<Phase, string> = {
  given: 'Prepare data and check the initial state.',
  when: 'Choose the business commands to execute.',
  then: 'Check the resulting business state.'
};
const containsRow = (rows: JourneyRow[], id: string): boolean =>
  rows.some(row => row.id === id || (row.kind === 'foreach' && containsRow(row.rows, id)));
const snapshotLabel = (version?: ModelingWorkspaceVersionSummary) => version
  ? `v${version.versionNo}${version.release?.label ? ` · ${version.release.label}` : ''}${version.message ? ` · ${version.message}` : ''}` : 'Unavailable';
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
  const [versionDiagnostics, setVersionDiagnostics] = useState<string[]>([]);
  const [newVersionId, setNewVersionId] = useState<string>();
  const [phase, setPhase] = useState<Phase>();
  const [casePanel, setCasePanel] = useState<'case' | 'details' | 'history'>('case');
  const [exportCase, setExportCase] = useState<JourneyHistory>();
  const [search, setSearch] = useState('');
  const [openedPrior, setOpenedPrior] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string }>();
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

  useEffect(() => {
    if (rowError) document.getElementById(`journey-step-${rowError.id}`)?.scrollIntoView({ block: 'center' });
  }, [rowError]);

  function select(next: JourneyDraft, start = false) {
    if (dirty && !window.confirm('Discard unsaved changes to this draft?')) return;
    setDraft(next);
    setDirty(next.revision === 0);
    setError('');
    setNotice('');
    setTab('author');
    setPhase(start ? 'when' : undefined);
    setCasePanel('case');
    setOpenedPrior('');
    setRowError(undefined);
  }

  function change(next: JourneyDraft) {
    setDraft(next);
    setDirty(true);
    setNotice('');
    setRowError(undefined);
  }

  function changeBody(body: JourneyBody) {
    if (draft) change({ ...draft, body });
  }

  async function post(action: Record<string, unknown>, message: string, saveFirst?: JourneyDraft) {
    setBusy(true);
    setRowError(undefined);
    setError('');
    setNotice('');
    try {
      const send = <T,>(body: Record<string, unknown>) => read<T>(api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      if (saveFirst) {
        const savedDraft = await send<JourneyDraft>({ action: 'save', draft: saveFirst });
        setDraft(savedDraft);
        setDirty(false);
        setRefresh(n => n + 1);
        action = { ...action, revision: savedDraft.revision };
      }
      const result = await send<unknown>(action);
      if (action.action === 'save' || action.action === 'submit') setDraft(result as JourneyDraft);
      if (action.action === 'submit') setCasePanel('case');
      if (action.action === 'approve' && draft) setDraft({ ...draft, revision: draft.revision + 1 });
      if (action.action === 'save' || action.action === 'submit' || action.action === 'approve') setDirty(false);
      setRefresh(n => n + 1);
      setNotice(message);
    } catch (error) {
      const rowId = error instanceof JourneyRequestError ? error.rowId : undefined;
      const message = error instanceof Error ? error.message : 'Unable to save the journey.';
      const phase = draft && rowId ? phases.find(phase => containsRow(draft.body[phase], rowId)) : undefined;
      if (rowId && phase && !saved?.submitted) {
        setCasePanel('case');
        setPhase(phase);
        setRowError({ id: rowId, message });
      } else setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrentModelVersion() {
    setBusy(true);
    setError('');
    setNotice('');
    setVersionDiagnostics([]);
    try {
      const version = await read<ModelingWorkspaceVersionSummary>(api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save-model-version' })
      });
      setRecords(current => current && ({
        ...current, headVersionId: version.id,
        versions: [version, ...current.versions.filter(item => item.id !== version.id)]
      }));
      setNewVersionId(version.id);
      setNotice(`Model v${version.versionNo} is ready. Choose it for new cases or update an existing draft to use it.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save the current model.');
      if (error instanceof JourneyRequestError) setVersionDiagnostics(error.diagnostics);
    } finally {
      setBusy(false);
    }
  }

  async function importPreparation(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const catalog = preparationCatalogSchema.parse(JSON.parse(await file.text()));
      await post({ action: 'preparation-catalog', catalog }, 'Workspace preparation catalog saved.');
    } catch {
      setError('This file does not contain a supported preparation catalog. Check its flow IDs and input/output types.');
    }
  }

  function useWorkspacePreparation() {
    if (!draft || !records?.preparationCatalog) return;
    const flows = new Map(draft.preparation.flows.map(flow => [flow.id, flow]));
    for (const flow of records.preparationCatalog.flows) flows.set(flow.id, flow);
    change({ ...draft, preparation: { schemaVersion: 1, flows: [...flows.values()] } });
  }

  const saved = records?.drafts.find(row => row.id === draft?.id && row.revision === draft.revision);
  const visibleDrafts = records?.drafts.filter(row => (row.body.title || 'Untitled case').toLowerCase().includes(search.trim().toLowerCase()));
  const approved = records?.history.find(entry => entry.item.id === draft?.id && entry.model.versionId === draft?.versionId);
  const caseHistory = records?.history.filter(entry => entry.item.id === draft?.id) ?? [];
  const previous = caseHistory[0];
  const inReview = saved?.submitted && !dirty;
  const currentApproval = !dirty && approved && (!records?.requiresVerifiedReviews || approved.reviewSource === 'proxy')
    && sameContent(draft?.body, {
      title: approved.item.title, intent: approved.item.intent, parameters: approved.item.parameters,
      given: approved.item.given, when: approved.item.when, then: approved.item.then
    });
  const activeCatalog = catalog && catalog.versionId === versionId ? catalog.data : undefined;
  const editableDraft = draft && {
    id: draft.id, revision: draft.revision, versionId: draft.versionId, body: draft.body, preparation: draft.preparation
  };
  const startCase = () => {
    const id = records?.headVersionId ?? records?.versions[0]?.id;
    if (id) select(newDraft(id, records?.preparationCatalog ?? { schemaVersion: 1, flows: [] }), true);
  };
  function openExport(entry?: JourneyHistory) {
    setExportCase(entry);
    setNewVersionId(undefined);
    setError('');
    setVersionDiagnostics([]);
    setNotice('');
    setTab('export');
  }
  function editPhase(next: Phase) {
    setPhase(phase === next ? undefined : next);
    setCasePanel('case');
  }
  return <main className="journey-workspace">
    <header className="journey-header">
      <Link to="/" onClick={event => {
        if (dirty && !window.confirm('Discard unsaved changes to this draft?')) event.preventDefault();
      }}><ArrowLeft size={16} aria-hidden="true" /> Model workspace</Link>
      <div className="journey-header-title"><h1>Journey acceptance</h1>{records && <span>{records.workspaceName}</span>}</div>
      <button type="button" disabled={!records || busy} aria-pressed={tab === 'export' && !exportCase}
        onClick={() => openExport()}><Download size={15} aria-hidden="true" /> Export journey cases</button>
    </header>
    {error && <p className="journey-error" role="alert">{error}</p>}
    {!!versionDiagnostics.length && <ModelDiagnostics diagnostics={versionDiagnostics} />}
    {notice && <p className="journey-notice" role="status">{notice}</p>}
    {!records && !error && <p role="status">Loading workspace…</p>}
    {records && <div className="journey-layout">
      <aside className="journey-list" aria-label="Journey cases">
        <div className="journey-list-title"><h2>Cases</h2>
          <button type="button" className="journey-primary" disabled={busy || !records.versions.length} onClick={startCase}>
            <Plus size={15} aria-hidden="true" /> New case
          </button>
        </div>
        {(records.drafts.length > 3 || search) && <label className="journey-search"><Search size={16} aria-hidden="true" />
          <input aria-label="Filter cases" placeholder="Find a case" value={search} onChange={e => setSearch(e.target.value)} />
        </label>}
        <div className="journey-case-list">
          {draft?.revision === 0 && <button type="button" aria-current={tab === 'author' ? 'true' : undefined}
            onClick={() => setTab('author')}>{draft.body.title || 'New case'}<span>Unsaved</span></button>}
          {visibleDrafts?.length === 0 && search && <p>No matching cases.</p>}
          {visibleDrafts?.map(row => <button type="button" key={row.id} disabled={busy}
            aria-current={row.id === draft?.id && tab === 'author' ? 'true' : undefined}
            onClick={() => row.id === draft?.id ? setTab('author') : select(row)}>
            <strong>{row.body.title || 'Untitled case'}</strong>
            <span>{row.submitted ? 'In review' : records.history.some(entry => entry.item.id === row.id) ? 'Has approved versions' : 'Draft'}</span>
          </button>)}
        </div>
        <details className="journey-preparation-settings">
          <summary>Workspace settings</summary>
          {!records.headVersionId && <button type="button" disabled={busy} onClick={saveCurrentModelVersion}>Save current model as a version</button>}
          {(!records.requiresVerifiedReviews || records.reviewer) && <Field label="Import a preparation catalog">
            <input type="file" accept=".json,application/json" disabled={busy} onChange={importPreparation} />
          </Field>}
          {records.preparationCatalog?.flows.length ? <ul>
            {records.preparationCatalog.flows.map(flow => <li key={flow.id}>{flow.title}</li>)}
          </ul> : <p className="journey-muted">No preparation flows registered.</p>}
        </details>
      </aside>
      {tab === 'export' ? <div className="journey-content">
        <button className="journey-back" type="button" onClick={() => setTab('author')}>
          <ArrowLeft size={15} aria-hidden="true" /> {draft ? 'Back to case' : 'Back to cases'}
        </button>
        <JourneyExports key={newVersionId ?? (exportCase ? caseKey(exportCase.item) : 'library')}
          preferredVersion={newVersionId ?? exportCase?.model.versionId} selectedCase={newVersionId ? undefined : exportCase}
          onSaveModel={saveCurrentModelVersion} records={records} workspaceId={workspaceId} api={api} busy={busy}
          onSaveSet={set => post({ action: 'parameter-set', set }, 'Parameter set version saved.')} />
      </div> : !draft ? <section className="journey-empty">
        <h2>{records.versions.length ? 'Choose a case to open' : 'Save a model version to begin'}</h2>
        {!records.drafts.length && records.versions.length > 0 && <p>Start a case by selecting a business action to verify.</p>}
        <button type="button" className="journey-primary" disabled={busy}
          onClick={records.versions.length ? startCase : saveCurrentModelVersion}>
          {records.versions.length ? 'Create a case' : 'Save current model as a version'}
        </button>
      </section> : <section className="journey-content">
        <fieldset disabled={busy} className="journey-author">
          <div className="journey-case-header">
            <div className="journey-case-identity">
              <h2>{draft.body.title || 'New acceptance case'}</h2>
              <div className="journey-case-meta">
                <span className="journey-case-status" data-status={inReview || currentApproval ? 'review' : 'draft'}>
                  {inReview ? 'In review' : dirty ? 'Unsaved draft' : currentApproval ? `Approved v${approved?.item.version}` : 'Saved draft'}
                </span>
                <span>Model {snapshotLabel(records.versions.find(version => version.id === draft.versionId))}</span>
                {approved && !currentApproval && <span>Approved v{approved.item.version}</span>}
              </div>
              {draft.body.intent && <p>{draft.body.intent}</p>}
            </div>
            {approved && <button type="button" onClick={() => openExport(approved)}><Download size={15} /> Export v{approved.item.version}</button>}
          </div>
          <nav className="journey-case-nav" aria-label="Case views">
            <button type="button" aria-pressed={casePanel === 'case'} onClick={() => setCasePanel('case')}>{inReview ? 'Review' : 'Case'}</button>
            {!inReview && <button type="button" aria-pressed={casePanel === 'details'} onClick={() => setCasePanel('details')}>Details & parameters</button>}
            <button type="button" aria-pressed={casePanel === 'history'} onClick={() => setCasePanel('history')}>Approved versions</button>
          </nav>
          {casePanel === 'details' && !inReview ? <div className="journey-stage-panel journey-case-details">
            <Field label="Case title"><input value={draft.body.title} maxLength={160}
              onChange={e => changeBody({ ...draft.body, title: e.target.value })} /></Field>
            <Field label="Acceptance intent"><textarea value={draft.body.intent} maxLength={10000} rows={3}
              onChange={e => changeBody({ ...draft.body, intent: e.target.value })} /></Field>
            <Field label="Model version"><select value={draft.versionId}
              onChange={e => { setError(''); change({ ...draft, versionId: e.target.value }); }}>
              {records.versions.map(version => <option value={version.id} key={version.id}>{snapshotLabel(version)}</option>)}
            </select></Field>
            <h3>Runtime parameters</h3>
            <ParameterDefinitions parameters={draft.body.parameters}
              onChange={parameters => changeBody({ ...draft.body, parameters })} />
          </div> : casePanel === 'history' ? <div className="journey-stage-panel journey-history">
            {!caseHistory.length && <p>No approved versions yet.</p>}
            {caseHistory.map(entry => {
              const id = caseKey(entry.item);
              return <section className="journey-approved" key={id}>
                <div className="journey-row">
                  <button type="button" aria-expanded={openedPrior === id} onClick={() => setOpenedPrior(openedPrior === id ? '' : id)}>
                    Approved v{entry.item.version}
                  </button>
                  <span>{entry.item.approval.reviewer} · {new Date(entry.item.approval.reviewedAt).toLocaleDateString()}</span>
                  <button type="button" onClick={() => openExport(entry)}>Export</button>
                </div>
                {openedPrior === id && <ReviewedSteps entry={entry} api={api} />}
              </section>;
            })}
          </div> : activeCatalog ? <div className="journey-stage-panel journey-case-body">
            <JourneyBusinessSummary body={draft.body} catalog={activeCatalog} flows={draft.preparation.flows}
              onEdit={inReview ? undefined : editPhase} editing={inReview ? undefined : phase} showParameters={inReview}
              editor={phase && <>
                {phase === 'given' && records.preparationCatalog?.flows.some(flow =>
                  !draft.preparation.flows.some(existing => existing.id === flow.id && JSON.stringify(existing) === JSON.stringify(flow))) &&
                  <button type="button" onClick={useWorkspacePreparation}>Use workspace preparation flows</button>}
                <JourneyPhases body={draft.body} catalog={activeCatalog} flows={draft.preparation.flows}
                  disabled={busy} onChange={body => {
                    const first = activeCatalog.commands.find(op => op.id === body.when[0]?.elementId);
                    const title = first?.label.split(' › ').at(-1);
                    changeBody(title && !body.title.trim() ? { ...body, title: title.slice(0, 160) } : body);
                  }} selected={phase} rowError={rowError} />
                {phase === 'when' && draft.body.when.length > 0 && !draft.body.then.length && <button type="button"
                  className="journey-next" onClick={() => {
                    setPhase('then');
                    requestAnimationFrame(() => document.getElementById('journey-section-then')?.scrollIntoView({ block: 'nearest' }));
                  }}>Define expected results →</button>}
              </>} />
            {inReview && previous && <JourneyChangeSummary body={draft.body} previous={previous.item}
              version={previous.item.version} catalog={activeCatalog} flows={draft.preparation.flows}
              modelChanged={previous.model.versionId !== draft.versionId}
              preparationChanged={JSON.stringify(previous.preparation) !== JSON.stringify(draft.preparation)} />}
          </div> : <div className="journey-stage-panel">
            {error ? <button type="button" onClick={() => setCasePanel('details')}>Choose another model version</button>
              : <p role="status">Loading model…</p>}
          </div>}
          {!currentApproval && <div className="journey-review">
            <span>{inReview ? records.reviewer ? `Reviewer · ${records.reviewer}` : 'Reviewer permission required'
              : !draft.body.when.length ? 'Choose a business action to begin.' : !draft.body.then.length ? 'Add an expected result before review.' : ''}</span>
            {inReview ? <>
              <button type="button" onClick={() => { change(draft); setCasePanel('case'); }}>Return to editing</button>
              <button type="button" className="journey-primary" disabled={!records.reviewer || !activeCatalog} onClick={() =>
                post({ action: 'approve', id: draft.id, revision: draft.revision }, 'Case version approved.')}>Approve revision</button>
            </> : <>
              {dirty && <button type="button" onClick={() => editableDraft &&
                post({ action: 'save', draft: editableDraft }, 'Draft saved.')}>Save draft</button>}
              <button type="button" className="journey-primary" disabled={!activeCatalog || !draft.body.when.length || !draft.body.then.length}
                onClick={() => post({ action: 'submit', id: draft.id, revision: draft.revision },
                  'Validated and submitted for review.', dirty ? editableDraft : undefined)}>
                {dirty ? 'Save and submit' : 'Submit for review'}
              </button>
            </>}
          </div>}
        </fieldset>
      </section>}
    </div>}
  </main>;
}

function JourneyPhases({ body, catalog, flows, disabled, onChange, selected, rowError }: {
  body: JourneyBody; catalog: JourneyCatalog; flows: JourneyDraft['preparation']['flows'];
  disabled: boolean; onChange: (body: JourneyBody) => void; selected?: Phase; rowError?: { id: string; message: string };
}) {
  return phases.map((phase, index) => {
    if (selected && selected !== phase) return null;
    const scope = { parameters: body.parameters, outputs: phases.slice(0, index)
      .flatMap(previous => outputsAfter(body[previous], catalog, flows)) };
    return <section key={phase} className="journey-phase">
      {selected && <p className="journey-muted">{phaseDescriptions[phase]}</p>}
      <JourneyStepEditor phase={phase} rows={body[phase]} catalog={catalog} flows={flows}
        preferredObservations={body.when.flatMap(row => catalog.commands.find(op => op.id === row.elementId)?.relatedObservations ?? [])}
        scope={scope} disabled={disabled} rowError={rowError} onChange={(rows: JourneyRow[]) => onChange({ ...body, [phase]: rows })} />
    </section>;
  });
}

class JourneyRequestError extends Error {
  constructor(message: string, public readonly rowId?: string, public readonly diagnostics: string[] = []) { super(message); }
}

async function read<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new JourneyRequestError(data.error ?? 'Journey acceptance request failed.', data.rowId, data.diagnostics);
  return data as T;
}

function ModelDiagnostics({ diagnostics }: { diagnostics: string[] }) {
  return <details className="journey-approved">
    <summary>Model validation details ({diagnostics.length})</summary>
    <ul>{diagnostics.map((diagnostic, index) => <li key={index}>{diagnostic}</li>)}</ul>
  </details>;
}

function JourneyExports({ records, workspaceId, api, busy, onSaveSet, onSaveModel, preferredVersion, selectedCase }: {
  records: Records; workspaceId: string; api: string; busy: boolean;
  onSaveSet: (set: Omit<JourneyParameterSet, 'version'>) => void;
  onSaveModel: () => void; preferredVersion?: string; selectedCase?: JourneyHistory;
}) {
  const [versionId, setVersionId] = useState(preferredVersion ?? records.history[0]?.model.versionId ?? records.headVersionId ?? records.versions[0]?.id ?? '');
  const [cases, setCases] = useState<string[]>(() =>
    selectedCase && (!records.requiresVerifiedReviews || selectedCase.reviewSource === 'proxy') ? [caseKey(selectedCase.item)] : []);
  const [sets, setSets] = useState<string[]>([]);
  const [parameterCase, setParameterCase] = useState('');
  const [viewCase, setViewCase] = useState('');
  const [modelCheck, setModelCheck] = useState<{ versionId: string; sourceSha256?: string; error?: string; diagnostics?: string[] }>();
  useEffect(() => {
    if (!versionId) return;
    const ctrl = new AbortController();
    read<{ model: JourneyModel }>(api + '&' + new URLSearchParams({ versionId }), { signal: ctrl.signal })
      .then(({ model }) => setModelCheck({ versionId, sourceSha256: model.sourceSha256 }))
      .catch(error => {
        if (!ctrl.signal.aborted) setModelCheck({ versionId, error: error.message, diagnostics: error.diagnostics });
      });
    return () => ctrl.abort();
  }, [api, versionId]);
  const checked = modelCheck?.versionId === versionId ? modelCheck : undefined;
  const exportReady = !!checked && !checked.error;
  const isExportable = (entry: JourneyHistory) => !records.requiresVerifiedReviews || entry.reviewSource === 'proxy';
  const eligible = records.history.filter(entry => entry.model.versionId === versionId
    && (!selectedCase || caseKey(entry.item) === caseKey(selectedCase.item)));
  const approved = eligible.find(entry => caseKey(entry.item) === parameterCase)?.item;
  const query = new URLSearchParams({ versionId, export: '1' });
  for (const item of cases) query.append('case', item);
  for (const item of sets) query.append('set', item);
  return <section className="journey-export">
    <div className="journey-export-heading">
    <h2>{selectedCase ? `Export · ${selectedCase.item.title}` : 'Export journey cases'}</h2>
    {selectedCase ? <span>Model {snapshotLabel(records.versions.find(version => version.id === versionId))}</span>
      : <Field label="Model version"><select value={versionId} onChange={e => {
      setVersionId(e.target.value);
      setCases([]);
      setSets([]);
      setParameterCase('');
      setViewCase('');
    }}>{records.versions.map(version => <option value={version.id} key={version.id}>{snapshotLabel(version)}</option>)}</select></Field>}
    </div>
    {versionId && !checked && <p role="status">Checking the selected model version…</p>}
    {checked?.error && <div className="journey-approved">
      <p className="journey-error" role="alert">{checked.error}</p>
      {!!checked.diagnostics?.length && <ModelDiagnostics diagnostics={checked.diagnostics} />}
      <button type="button" disabled={busy} onClick={onSaveModel}>Save current model as a new version</button>
    </div>}
    {!eligible.length && <p>No approved cases for this model version. Submit a case for review and approve it to export <code>journey-cases.json</code>.</p>}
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
        {!isExportable(entry) && <p className="journey-muted">Review this revision in the shared workspace before export.</p>}
        <label className="journey-check"><input type="checkbox" disabled={!exportReady || !isExportable(entry)} checked={chosen} onChange={e => {
          setCases(e.target.checked ? [...cases, key] : cases.filter(id => id !== key));
          if (!e.target.checked) setSets(sets.filter(id => !id.startsWith(key + '/')));
        }} />Include this case version</label>
        {records.parameterSets.filter(set => set.caseId === item.id && set.caseVersion === item.version).map(set => {
          const id = setKey(set);
          return <label key={id} className="journey-check"><input type="checkbox" disabled={!exportReady || !chosen} checked={sets.includes(id)}
            onChange={e => setSets(e.target.checked ? [...sets, id] : sets.filter(key => key !== id))} />{set.id} · set v{set.version}</label>;
        })}
      </details>;
    })}
    <div className="journey-row journey-export-actions">
      {cases.length > 0 && <span>{cases.length} {cases.length === 1 ? 'case version' : 'case versions'} · {sets.length} parameter sets</span>}
      {exportReady && cases.length > 0
        ? <a className="journey-button journey-primary" href={api + '&' + query}>Download journey-cases.json</a>
        : <button type="button" disabled>Download journey-cases.json</button>}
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
    {exportReady && <details className="journey-approved journey-export-model">
      <summary>Matching code generation model (optional)</summary>
      <p>Download the matching model if the application project needs this snapshot.</p>
      {checked.sourceSha256 && <p>Model SHA-256 <code style={{ overflowWrap: 'anywhere' }}>{checked.sourceSha256}</code></p>}
      <a className="journey-button"
        href={'/api/modeling/codegen-model?' + new URLSearchParams({ workspaceId, versionId })}>Download codegen-model.json</a>
    </details>}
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
    <JourneyBusinessSummary body={entry.item} catalog={catalog} flows={entry.preparation.flows} />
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
