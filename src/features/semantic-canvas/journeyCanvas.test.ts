import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {parseMedol} from '../../lib/dslParser';
import {analyzeModel} from '../model-analysis/modelAnalysis';
import {commandSteps, sliceLabels, statePaths} from './journeySteps';

test('real training configuration resolves federation activation, actor and creation history', () => {
  const text = readFileSync(process.env.MEDOL_JOURNEY_FIXTURE ?? new URL('../../../examples/fl/federation-learning.medol', import.meta.url), 'utf8');
  const model = parseMedol(text);
  const analysis = analyzeModel(model);
  const stage = model.userJourneys!.flatMap(j => j.stages).find(s => s.name === 'ConfigureTraining')!;
  const step = commandSteps(model.contexts.find(c => c.name === stage.context)!).find(s => s.command.name === 'DefineTrainingRunConfiguration')!;
  assert.deepEqual(sliceLabels(step.slice, 'actor'), ['MLOpsEngineer']);
  const ref = analysis.references.find(r => r.command.id === step.command.id && r.field === 'federationId')!;
  assert.equal(ref.selected?.conditions[0].right, 'Active');
  const path = statePaths(analysis, ref).find(p => p.operation.source.name === 'ActivateFederation')!;
  assert.equal(path.predecessors.find(p => p.source.name === 'CreateFederation')?.to, 'Draft');
});
