import type { ReactNode } from 'react';
import type { JourneyBody, JourneyCatalog, JourneyFlow, JourneyRow } from '../../contracts/journeyAcceptance';
import { humanize } from '../../lib/name';
import { journeyPhases, summarizeJourney, type JourneyPhase } from './journeyAuthoring';

export const businessPhaseLabels = {
  given: 'Starting conditions', when: 'Business actions', then: 'Expected results'
} satisfies Record<JourneyPhase, string>;

type SummaryRow = ReturnType<typeof summarizeJourney>[JourneyPhase][number];
function SummaryList({ rows }: { rows: SummaryRow[] }) {
  return <ol className="journey-summary-list">
    {rows.map(row => <li key={row.id}>
      <strong>{row.title}</strong>
      {!!row.lines.length && <ul>{row.lines.map((line, index) => <li key={index}>{line}</li>)}</ul>}
      {!!row.children?.length && <SummaryList rows={row.children} />}
    </li>)}
  </ol>;
}

export function JourneyBusinessSummary({ body, catalog, flows, onEdit, editing, editor, showParameters = true }: {
  body: JourneyBody; catalog: JourneyCatalog; flows: JourneyFlow[]; onEdit?: (phase: JourneyPhase) => void;
  editing?: JourneyPhase; editor?: ReactNode; showParameters?: boolean;
}) {
  const sections = summarizeJourney(body, catalog, flows);
  return <div className="journey-business-summary">
    {journeyPhases.map(phase => <section key={phase} id={onEdit ? `journey-section-${phase}` : undefined}
      className="journey-summary-section" data-editing={editing === phase || undefined}>
      <div className="journey-summary-heading">
        <h3>{businessPhaseLabels[phase]}</h3>
        {onEdit && <button type="button" aria-expanded={editing === phase} aria-controls={editing === phase ? `journey-section-editor-${phase}` : undefined}
          onClick={() => onEdit(phase)}>
          {editing === phase ? 'Done' : sections[phase].length ? 'Edit' : 'Add'}
          <span className="sr-only"> {businessPhaseLabels[phase].toLowerCase()}</span>
        </button>}
      </div>
      {editing === phase ? <div id={`journey-section-editor-${phase}`}>{editor}</div>
        : sections[phase].length ? <SummaryList rows={sections[phase]} />
          : <p className="journey-muted">{phase === 'given' ? 'No starting conditions.' :
            phase === 'when' ? 'Choose what you want to test.' : 'Choose what counts as a pass.'}</p>}
    </section>)}
    {showParameters && !!Object.keys(body.parameters).length && <section className="journey-summary-section">
      <h3>Parameters used at run time</h3>
      <dl>{Object.entries(body.parameters).map(([key, parameter]) => <div key={key}>
        <dt>{humanize(key)}</dt>
        <dd>{parameter.type}{parameter.minimum !== undefined ? ` · minimum ${parameter.minimum}` : ''}
          {parameter.maximum !== undefined ? ` · maximum ${parameter.maximum}` : ''}</dd>
      </div>)}</dl>
    </section>}
  </div>;
}

export function sameContent(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => sameContent(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) || Array.isArray(right)) return false;
  const entries = Object.entries(left);
  return entries.length === Object.keys(right).length && entries.every(([key, value]) =>
    Object.hasOwn(right, key) && sameContent(value, (right as Record<string, unknown>)[key]));
}

export function JourneyChangeSummary({ body, previous, catalog, flows, version, modelChanged, preparationChanged }: {
  body: JourneyBody; previous: JourneyBody; catalog: JourneyCatalog; flows: JourneyFlow[];
  version: number; modelChanged: boolean; preparationChanged: boolean;
}) {
  const currentSummary = summarizeJourney(body, catalog, flows);
  function changes(phase: JourneyPhase) {
    const current = body[phase];
    const old = previous[phase];
    const byId = new Map<string, JourneyRow>(old.map(row => [row.id, row]));
    const currentIds = new Set(current.map(row => row.id));
    const removed = old.flatMap((row, index) => currentIds.has(row.id) ? [] : [index + 1]);
    const updated = current.flatMap((row, index) => {
      const prior = byId.get(row.id);
      const status = prior ? sameContent(row, prior) ? undefined : 'Updated' : 'Added';
      return status ? [`${status} step ${index + 1} · ${currentSummary[phase][index].title}`] : [];
    });
    const oldOrder = old.filter(row => currentIds.has(row.id)).map(row => row.id);
    const newOrder = current.filter(row => byId.has(row.id)).map(row => row.id);
    return [...updated, ...removed.map(index => `Removed step ${index}`), ...(!sameContent(oldOrder, newOrder) ? ['Reordered steps'] : [])]
      .map(text => `${businessPhaseLabels[phase]} · ${text}`);
  }
  const changesList = [
    ...(modelChanged ? ['Changed the model version'] : []),
    ...(body.title === previous.title ? [] : ['Changed the case title']),
    ...(body.intent === previous.intent ? [] : ['Changed the acceptance intent']),
    ...(sameContent(body.parameters, previous.parameters) ? [] : ['Changed runtime parameters']),
    ...(preparationChanged ? ['Changed the referenced preparation catalog'] : []),
    ...journeyPhases.flatMap(changes)
  ];
  return <section className="journey-changes">
    <h3>Changes since approved v{version}</h3>
    {changesList.length ? <ul>{changesList.map(item => <li key={item}>{item}</li>)}</ul> : <p>No changes to report.</p>}
  </section>;
}
