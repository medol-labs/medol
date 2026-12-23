import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { configToDsl } from './configToDsl';
import { codegenModelToConfig } from './codegenToConfig';
import { parseMedol } from './dslParser';
import { modelToCodegenModel } from './dslToConfig';
import { analyzeFieldLineage } from './fieldLineage';

const source = 'import model-inference as Inference deploy Support';

function inferenceModel(text = source) {
  const model = parseMedol(text);
  assert.deepEqual(model.diagnostics, []);
  assert.deepEqual(analyzeFieldLineage(model).diagnostics, []);
  return modelToCodegenModel(model);
}

test('model inference is opt-in and can share a deployment with AI integration', () => {
  const ordinary = inferenceModel('context ModelInference {}');
  assert.deepEqual(ordinary.capabilityImports, []);
  assert.equal(ordinary.transitions.length, 0);
  const model = inferenceModel(source + '\nimport ai-integration as BusinessAi deploy Support');
  assert(model.capabilityImports.some(i => i.name === 'ModelInference' && i.alias === 'Inference'));
  assert(model.deployments?.some(d => d.name === 'Support' && d.contexts.some(c => c.name === 'ModelInference')));
});

test('inference guards distinguish retries, uncertain submissions and cancellation races', () => {
  const { transitions } = inferenceModel();
  const guards = (name: string) => {
    const t = transitions.find(t => t.command?.name === name);
    assert(t);
    return [t.fromStates ?? [t.from], t.event?.name, t.to];
  };
  assert.deepEqual(guards('ActivateBinding'), [['Draft', 'Disabled'], 'BindingActivated', 'Active']);
  assert.deepEqual(guards('RetryInference'), [['Failed'], 'InferenceRetryStarted', 'Submitting']);
  assert.deepEqual(guards('CancelCreatedInference'), [['Created'], 'CreatedInferenceCancelled', 'Cancelled']);
  assert.deepEqual(guards('CancelInference'), [['Running'], 'InferenceCancellationRequested', 'Cancelling']);
  assert.deepEqual(guards('ConfirmCancellation'), [['Cancelling', 'CancelUnknown'], 'InferenceCancelled', 'Cancelled']);
  assert.deepEqual(guards('CompleteInference'), [
    ['Submitting', 'Running', 'Cancelling', 'SubmitUnknown', 'CancelUnknown'], 'InferenceCompleted', 'Completed'
  ]);
  for (const t of transitions) {
    assert(!(t.fromStates ?? [t.from]).some(state => state === 'Completed' || state === 'Cancelled'));
  }
});

test('completion retains the frozen binding and separates attempt history from task results', () => {
  const { slices } = inferenceModel();
  const creation = slices.find(s => s.name === 'CreateInferenceTask')!;
  assert.deepEqual(creation.commands[0].fields.filter(f => !f.generated).map(f => f.name),
    ['requestId', 'operation', 'inputJson']);
  const completed = slices.find(s => s.name === 'CompleteInference')!.events[0];
  for (const key of ['capabilityId', 'bindingId', 'revision', 'schemaDigest', 'modelVersion', 'requestId', 'inputDigest', 'callerScope', 'maxAttempts', 'supportsCancellation']) {
    assert(creation.events[0].fields.some(f => f.name === key));
    assert.deepEqual(completed.fields.find(f => f.name === key)?.source,
      { kind: 'direct', from: ['InferenceTaskCreated.' + key], eventRefs: [{
        id: creation.events[0].id, context: creation.context, name: 'InferenceTaskCreated',
        path: 'InferenceTaskCreated.' + key, members: [key]
      }] });
  }
  const projections = slices.flatMap(s => s.readmodels);
  const fields = (name: string) => projections.find(r => r.name === name)!.fields;
  assert.equal(fields('InferenceAttemptHistory').find(f => f.idAttribute)?.name, 'attemptId');
  assert.equal(fields('InferenceResult').find(f => f.idAttribute)?.name, 'taskId');
  assert(!fields('InferenceTaskList').some(f => ['inputJson', 'outputJson'].includes(f.name)));
});

test('submission uncertainty never confirms a cancellation and a denied cancellation resumes running', () => {
  const { transitions } = inferenceModel();
  function follow(...commands: string[]) {
    let state = 'Created';
    for (const name of commands) {
      const t = transitions.find(t => t.command?.name === name);
      assert(t?.to, name);
      if (!(t.fromStates ?? [t.from]).includes(state)) return 'blocked';
      state = t.to;
    }
    return state;
  }
  const submit = ['StartInferenceAttempt', 'MarkSubmissionUnknown'];
  assert.equal(follow(...submit, 'ConfirmCancellation'), 'blocked');
  assert.equal(follow(...submit, 'RetryInference'), 'blocked');
  assert.equal(follow(...submit, 'CompleteInference'), 'Completed');
  const running = [...submit, 'RecordAcceptance', 'RecordInferenceProgress'];
  assert.equal(follow(...running), 'Running');
  assert.equal(follow(...running, 'ConfirmCancellation'), 'blocked');
  const cancelling = [...running, 'CancelInference', 'MarkCancellationUnknown'];
  assert.equal(follow(...cancelling, 'RecordCancellationDenied'), 'Running');
  assert.equal(follow(...cancelling, 'ConfirmCancellation'), 'Cancelled');
  assert.equal(follow(...cancelling, 'CompleteInference'), 'Completed');
  assert.equal(follow(...cancelling, 'RecordAcceptance'), 'blocked');
  assert.equal(follow(...submit, 'FailInference', 'RetryInference', 'CompleteInference'), 'Completed');
});

test('capabilities pin versioned schemas and binding revisions have executable limits', () => {
  const { slices, transitions } = inferenceModel();
  const definition = slices.find(s => s.name === 'DefineCapability')!;
  assert.deepEqual(definition.commands[0].fields.filter(f => !f.generated).map(f => f.name),
    ['operation', 'inputSchema', 'outputSchema']);
  assert(definition.events[0].fields.find(f => f.name === 'schemaDigest')?.portOutput);
  assert.deepEqual(transitions.find(t => t.command?.name === 'EnableCapability')?.fromStates, ['Draft', 'Disabled']);
  const binding = slices.find(s => s.name === 'DefineBinding')!;
  assert.deepEqual(binding.commands[0].fields.find(f => f.name === 'capabilityId')?.source?.from,
    ['InferenceCapabilityCatalog.capabilityId']);
  const expressions = new Set(slices.flatMap(s => s.specifications.flatMap(spec => spec.expressions)));
  for (const guard of [
    'unique InferenceCapability.operation',
    'unique (InferenceBinding.capabilityId, InferenceBinding.revision)',
    'assert DefineBinding.revision > 0', 'assert DefineBinding.timeoutSeconds > 0',
    'assert DefineBinding.maxAttempts > 0', 'assert RecordInferenceProgress.progressPercent >= 0',
    'assert RecordInferenceProgress.progressPercent <= 100'
  ]) assert(expressions.has(guard), guard);
});

test('decision scenarios document stale attempts, conflicting input and retry limits', () => {
  const { slices } = inferenceModel();
  function rejection(slice: string, reason: string) {
    const spec = slices.find(s => s.name === slice)?.specifications.find(s =>
      !Array.isArray(s.then) && s.then.outcome === 'REJECT' && s.then.description === reason);
    assert(spec, slice + ' / ' + reason);
    return spec;
  }
  for (const name of ['CompleteInference', 'FailInference', 'RecordAcceptance', 'RecordInferenceProgress',
    'MarkSubmissionUnknown', 'MarkCancellationUnknown', 'RecordCancellationDenied', 'ConfirmCancellation']) {
    const stale = rejection(name, 'Stale attempt');
    const current = stale.given[0].fields.find(f => f.name === 'attemptId')?.example;
    const reported = stale.when[0].fields.find(f => f.name === 'attemptId')?.example;
    assert(current && reported && current !== reported);
  }
  rejection('CreateInferenceTask', 'Request ID reused with different input');
  rejection('ActivateBinding', 'Another revision is active');
  rejection('RetryInference', 'Failure is not retryable');
  rejection('RetryInference', 'Attempt limit exhausted');
  rejection('RetryInference', 'Stale retry');
  rejection('CompleteInference', 'Wrong model version');
  rejection('DispatchInference', 'Dispatch for obsolete attempt');
  rejection('DispatchCancellation', 'Cancellation for obsolete attempt');
  rejection('ConfirmCancellation', 'Cancellation not requested');
  for (const name of ['StartInferenceAttempt', 'RetryInference']) {
    const fields = slices.find(s => s.name === name)!.events[0].fields;
    assert.equal(fields.find(f => f.name === 'attemptNo')?.source?.kind, 'derived');
    assert(!fields.some(f => f.name === 'attemptNo' && f.portOutput));
  }
});

test('automation dispatches only after attempts are recorded and scheduling binds the scan command', () => {
  const model = inferenceModel(source + `
    import scheduling as Schedules deploy Support
    extend Schedules {
      provider scheduledCommand from ModelInference.ObserveDueInferences {
        occurrenceId occurrenceId
      }
    }`);
  const flows = model.slices.filter(s => s.context === 'ModelInference')
    .flatMap(s => s.processors.map(p => [p.metadata?.on, p.metadata?.emits]));
  assert.deepEqual(flows, [
    ['InferenceTaskCreated', 'StartInferenceAttempt'],
    ['InferenceAttemptStarted', 'DispatchInference'],
    ['InferenceRetryStarted', 'DispatchInference'],
    ['InferenceCancellationRequested', 'DispatchCancellation']
  ]);
  assert.deepEqual(model.scheduling?.targets, [{
    key: 'ModelInference.ObserveDueInferences', context: 'ModelInference',
    command: 'ObserveDueInferences', occurrenceField: 'occurrenceId'
  }]);
  assert.equal(inferenceModel().scheduling, undefined);
});

test('data access scopes task projections to the owner while catalogs remain shared', () => {
  const model = inferenceModel('import data-access\n' + source);
  assert.equal(model.dataAccess?.enabled, true);
  assert.deepEqual(model.accessPolicies?.find(p => p.name === 'InferenceOwnerAccess')?.rules,
    [{ kind: 'scope', field: 'callerScope', source: 'identity.userId' }]);
  const views = model.slices.flatMap(s => s.readmodels);
  for (const name of ['InferenceTaskList', 'InferenceTaskDetail', 'InferenceAttemptHistory',
    'InferenceObservationCatalog', 'InferenceResult']) {
    const view = views.find(v => v.name === name)!;
    assert.equal(view.accessPolicy, 'InferenceOwnerAccess');
    assert(view.fields.some(f => f.name === 'callerScope' && f.type === 'UUID' && !f.optional));
    assert.equal(view.fields.find(f => f.idAttribute)?.name,
      ['InferenceAttemptHistory', 'InferenceObservationCatalog'].includes(name) ? 'attemptId' : 'taskId');
  }
  const list = views.find(v => v.name === 'InferenceTaskList')!;
  assert.deepEqual(list.eligibility?.find(e => e.profile === 'RetryInference')?.conditions, [
    { left: 'InferenceTask.state', operator: '==', right: 'Failed' },
    { left: 'InferenceTaskList.retryable', operator: '==', right: true }
  ]);
  assert.equal(views.find(v => v.name === 'InferenceCapabilityCatalog')?.accessPolicy, 'InferenceCatalogAccess');
});

test('documented imports and every task transition match the exported model', () => {
  const doc = readFileSync(new URL('../../docs/builtin-contexts/model-inference.md', import.meta.url), 'utf8');
  const examples = [...doc.matchAll(/```medol\n([\s\S]*?)```/g)].map(match => inferenceModel(match[1]));
  assert.equal(examples.length, 2);
  assert.equal(examples[1].scheduling?.targets[0].command, 'ObserveDueInferences');
  assert.equal(examples[1].dataAccess?.enabled, true);
  const transitions = examples[0].transitions.filter(t => t.owner.name === 'InferenceTask' && t.to);
  const rows = [...doc.matchAll(/^\| ([A-Za-z, ]+) \| (\w+) \| (\w+) \| (\w+) \|$/gm)];
  assert.deepEqual(rows.map(row => row[2]).sort(), transitions.map(t => t.command?.name).sort());
  for (const [, sources, command, event, target] of rows) {
    const t = transitions.find(t => t.command?.name === command)!;
    assert.equal(t.event?.name, event);
    assert.equal(t.to, target);
    assert.deepEqual(new Set(t.fromStates ?? [t.from ?? 'Initial']), new Set(sources.split(', ')));
  }
});

test('retry exports checked counter arithmetic and explicitly clears previous attempt data', () => {
  const { slices } = inferenceModel();
  const events = slices.flatMap(s => s.events);
  const field = (event: string, name: string) => events.find(e => e.name === event)!.fields.find(f => f.name === name)!;
  assert.deepEqual(field('InferenceAttemptStarted', 'attemptNo').source?.calculation, { kind: 'constant', value: 1 });
  assert.deepEqual(field('InferenceRetryStarted', 'attemptNo').source, {
    kind: 'derived', from: ['InferenceTask.attemptNo'], calculation: { kind: 'increment', by: 1 }
  });
  for (const name of ['progressPercent', 'observedAt', 'reasonCode', 'failedAt', 'retryable', 'executionId']) {
    const reset = field('InferenceRetryStarted', name);
    assert(reset.optional);
    assert.equal(reset.source?.calculation?.kind, 'clear');
    for (const view of slices.flatMap(s => s.readmodels)) {
      const target = view.fields.find(f => f.name === name);
      if (target) assert(target.source?.from.includes('InferenceRetryStarted.' + name), view.name);
    }
  }
});

test('state assertions have rejecting examples and dispatch is guarded before external work', () => {
  const model = inferenceModel();
  for (const name of ['RecordAcceptance', 'RecordInferenceProgress', 'CompleteInference', 'FailInference',
    'MarkSubmissionUnknown', 'MarkCancellationUnknown', 'ConfirmCancellation', 'RecordCancellationDenied',
    'CancelInference', 'DispatchInference', 'DispatchCancellation']) {
    const specs = model.slices.find(s => s.name === name)!.specifications;
    assert(specs.some(s => s.validates.includes('assert ' + name + '.attemptId == InferenceTask.attemptId')), name);
  }
  const checks = model.slices.flatMap(s => s.specifications.flatMap(spec => spec.validates));
  for (const guard of ['RetryInference.failedAttemptId == InferenceTask.attemptId',
    'InferenceTask.retryable == true', 'InferenceTask.attemptNo < InferenceTask.maxAttempts',
    'CompleteInference.actualVersion == InferenceTask.modelVersion', 'InferenceTask.supportsCancellation == true']) {
    assert(checks.includes('assert ' + guard), guard);
  }
  for (const [command, state] of [['DispatchInference', 'Submitting'], ['DispatchCancellation', 'Cancelling']]) {
    const transition = model.transitions.find(t => t.command?.name === command)!;
    assert.equal(transition.from, state);
    assert.equal(transition.to, state);
  }
});

test('invalid calculations fail semantic checks', () => {
  for (const field of ['count: Long derived = null', 'count: Long derived = 1.5',
    'count: Int derived = 2147483648', 'count: Long derived = Unknown.count + 1',
    'count: Long portOutput derived = 1']) {
    const model = parseMedol(`context C { slice Start {
      startsLifecycle command Start { id: UUID id } event Started { id: UUID id ${field} }
    } }`);
    assert(model.diagnostics.some(d => d.includes('Started.count')), field);
  }
});

test('legacy config retains event calculation syntax', () => {
  const config = codegenModelToConfig(inferenceModel());
  const text = configToDsl(config as Parameters<typeof configToDsl>[0]);
  assert(text.includes('attemptNo: Long derived = 1'));
  assert(text.includes('attemptNo: Long derived = InferenceTask.attemptNo + 1'));
  assert(text.includes('progressPercent: Int? derived = null'));
});

test('service class is server assigned, frozen across attempts and independent of provider mode', () => {
  const { slices, valueTypes } = inferenceModel();
  assert.deepEqual(valueTypes?.find(t => t.name === 'InferenceServiceClass')?.values, ['BATCH', 'INTERACTIVE']);
  assert.deepEqual(valueTypes?.find(t => t.name === 'InferenceExecutionMode')?.values, ['SYNC', 'ASYNC']);
  assert(!slices.flatMap(s => s.commands).some(c => c.fields.some(f => f.name === 'serviceClass')));
  const events = slices.flatMap(s => s.events);
  const field = (name: string) => events.find(e => e.name === name)?.fields.find(f => f.name === 'serviceClass');
  assert(field('InferenceTaskCreated')?.portOutput);
  for (const name of ['InferenceAttemptStarted', 'InferenceRetryStarted', 'InferenceDispatchQueued', 'InferenceCompleted']) {
    assert.deepEqual(field(name)?.source, {kind: 'direct', from: ['InferenceTaskCreated.serviceClass'], eventRefs: [{
      id: events.find(e => e.name === 'InferenceTaskCreated')!.id, context: 'ModelInference',
      name: 'InferenceTaskCreated', path: 'InferenceTaskCreated.serviceClass', members: ['serviceClass']
    }]});
  }
  for (const name of ['InferenceTaskList', 'InferenceTaskDetail', 'InferenceAttemptHistory', 'InferenceObservationCatalog', 'InferenceResult']) {
    assert(slices.flatMap(s => s.readmodels).find(v => v.name === name)?.fields.some(f =>
      f.name === 'serviceClass' && f.type === 'InferenceServiceClass' && f.query), name);
  }
});

test('start and both dispatch automations sequence on the inference task across retries', () => {
  const { slices } = inferenceModel();
  const expected = new Map([
    ['StartInference', 'InferenceTaskCreated'],
    ['DispatchInitialInference', 'InferenceAttemptStarted'],
    ['DispatchRetry', 'InferenceRetryStarted'],
  ]);
  const events = slices.flatMap(s => s.events);
  const processors = slices.flatMap(s => s.processors).filter(p => expected.has(p.name));
  assert.equal(processors.length, expected.size);
  for (const [name, event] of expected) {
    const trigger = events.find(e => e.name === event);
    assert(trigger);
    assert.deepEqual(processors.find(p => p.name === name)?.sequencing, {
      version: 1, mode: 'KEYED', origin: 'EXPLICIT',
      target: { context: 'ModelInference', name: 'InferenceTask', field: 'taskId' },
      bindings: [{ context: 'ModelInference', eventId: trigger.id, event, type: 'UUID', path: ['taskId'] }],
    });
  }
});
