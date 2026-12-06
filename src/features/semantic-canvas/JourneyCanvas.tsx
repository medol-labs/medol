import { useMemo, useState } from 'react';
import type { EmContext, EmUserJourney } from '../../lib/model';
import type { ModelAnalysis } from '../model-analysis/modelAnalysis';
import { commandSteps, sliceLabels, statePaths } from './journeySteps';

const label = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2');

export function JourneyCanvas({journey, contexts, analysis, locate}: {
  journey: EmUserJourney; contexts: EmContext[]; analysis: ModelAnalysis; locate: (id: string) => void;
}) {
  const stages = journey.stages.filter(s => contexts.some(c => c.name === s.context));
  const [stageId, selectStage] = useState('');
  const [commandId, selectCommand] = useState('');
  const stage = stages.find(s => s.id === stageId) ?? stages[0];
  function openStage(id: string) {
    selectStage(id);
    selectCommand('');
  }
  const context = contexts.find(c => c.name === stage?.context);
  const actionIndex = useMemo(() => new Map(contexts.flatMap(c =>
    commandSteps(c).map(step => [step.command.id, {...step, context: c}] as const)
  )), [contexts]);
  const actorBySlice = new Map([...actionIndex.values()].map(({slice}) => [slice.id, sliceLabels(slice, 'actor').map(label).join(', ')]));
  if (!context || !stage) return null;
  const steps = commandSteps(context);
  const step = steps.find(s => s.command.id === commandId) ?? steps.find(s => s.command.name === stage.name) ?? (steps.length === 1 ? steps[0] : undefined);
  const references = analysis.references.filter(r => r.command.id === step?.command.id);
  const events = new Set(step?.slice.elements.filter(e => e.kind === 'event').map(e => e.id));
  const reactions = analysis.operations.filter(op => op.contextId === context.id && op.source.id !== step?.command.id && op.triggers.some(t => events.has(t.id)));
  const nextStages = stages.filter(s => journey.transitions.some(t => t.source === stage.id && t.target === s.id));
  const selections = step ? nextStages.flatMap(next => analysis.references.filter(r =>
    actionIndex.get(r.command.id)?.context.name === next.context &&
    statePaths(analysis, r).some(path => path.operation.source.id === step.command.id)
  ).map(r => ({next, reference: r}))) : [];
  return <section className="journey-canvas" aria-label="Journey timeline">
    <nav aria-label="Journey stages">{stages.map(s => <button key={s.id} aria-pressed={s.id === stage.id} onClick={() => openStage(s.id)}>
      <small>{label(s.context)}</small>{label(s.name)}
    </button>)}</nav>
    <article>
      <h3>{label(stage.name)}</h3>
      {journey.transitions.filter(t => t.source === stage.id).map(t => <p key={t.target + t.condition}>Next stage · <button disabled={!stages.some(s => s.id === t.target)} onClick={() => openStage(t.target)}>{label(journey.stages.find(s => s.id === t.target)?.name ?? t.target)}</button> {t.condition && '(' + t.condition + ')'}</p>)}
      {steps.length > 0 && <label>Explore an action in {label(context.name)} <select value={step?.command.id ?? ''} onChange={e => selectCommand(e.target.value)}>
        <option value="">Select action</option>{steps.map(s => <option key={s.command.id} value={s.command.id}>{label(s.command.name)}</option>)}</select></label>}
      {step && <>
        <h4>{sliceLabels(step.slice, 'actor').map(label).join(', ')} · <button onClick={() => locate(step.command.id)}>{label(step.command.name)}</button></h4>
        {sliceLabels(step.slice, 'screen').length > 0 && <p>Screen · {sliceLabels(step.slice, 'screen').map(label).join(', ')}</p>}
        {sliceLabels(step.slice, 'event').length > 0 && <p>Outcomes · {sliceLabels(step.slice, 'event').map(label).join(', ')}</p>}
        {step.slice.resultingState && <p>Resulting state · <strong>{step.slice.resultingState}</strong></p>}
        {reactions.length > 0 && <section className="journey-related"><strong>Actions referencing this outcome</strong>
          {[...new Map(reactions.map(op => [op.source.id, op])).values()].map(op =>
            <button key={op.source.id} onClick={() => selectCommand(op.source.id)}>{label(op.source.name)}</button>)}
        </section>}
        {selections.length > 0 && <section className="journey-related"><strong>Selection in the next stage</strong>
          {selections.map(({next, reference}) => <button key={next.id + reference.id} onClick={() => { selectStage(next.id); selectCommand(reference.command.id); }}>
            {label(reference.command.name)} · {reference.field}
          </button>)}
        </section>}
        {references.map(r => <section className="journey-reference" key={r.id}>
          <strong>{label(r.field)}</strong> · {r.projectionIds.length === 1 ? <button onClick={() => locate(r.projectionIds[0])}>{r.sourcePath}</button> : r.sourcePath}
          {r.selected?.conditions.map((c,i) => <p key={i}>Selectable when {c.left} {c.operator} {String(c.rightReference ?? c.right)}</p>)}
          {statePaths(analysis, r).map(({operation, predecessors}) => <div key={operation.id}>
            {predecessors.map(prev => <span key={prev.id}><button onClick={() => locate(prev.source.id)}>{actorBySlice.get(prev.sliceId)} · {label(prev.source.name)}</button> ({prev.to}) · </span>)}
            <button onClick={() => locate(operation.source.id)}>{actorBySlice.get(operation.sliceId)} · {label(operation.source.name)}</button> ({operation.to})
          </div>)}
        </section>)}
      </>}
    </article>
  </section>;
}
