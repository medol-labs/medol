import type { EmContext, EmSlice } from '../../lib/model';
import { allContextSlices } from '../../lib/dslParser';
import type { ModelAnalysis, ReferenceUsage } from '../model-analysis/modelAnalysis';

export function commandSteps(context: EmContext) {
  return allContextSlices(context).flatMap(slice => slice.elements.filter(e => e.kind === 'command').map(command => ({slice, command})));
}

export function sliceLabels(slice: EmSlice, kind: 'actor' | 'screen' | 'event') {
  return slice.elements.filter(e => e.kind === kind).map(e => e.name);
}

// A state can be reached by multiple operations. Keep each alternative and only
// trace predecessors explicitly named by the operation's event reactions.
export function statePaths(analysis: ModelAnalysis, reference: ReferenceUsage) {
  if (reference.evidence !== 'declared' || reference.projectionIds.length !== 1) return [];
  const projection = analysis.projections.find(p => p.id === reference.projectionIds[0]);
  if (!projection) return [];
  return (reference.selected?.conditions ?? []).flatMap(c => {
    if (c.operator !== '==' || c.rightReference || typeof c.right !== 'string') return [];
    const owners = analysis.owners.filter(o => projection.ownerIds.includes(o.id) && c.left === o.name + '.state');
    if (owners.length !== 1) return [];
    const operations = analysis.operations.filter(op => op.ownerId === owners[0].id && op.outcomeEvidence === 'declared');
    return operations.filter(op => op.to === c.right).map(operation => ({
      operation,
      predecessors: operations.filter(prev => prev.events.some(event => operation.triggers.some(trigger => trigger.id === event.id)))
    }));
  });
}
