import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseMedol } from './dslParser';
import { parseMedolFile } from './medolProject';
import { modelToCodegenModel } from './codegenModel';
import { analyzeFieldLineage } from './fieldLineage';

const directory = 'import model-integration as Models deploy Support';
const inference = 'import model-inference as Inference deploy Support';
const ai = 'import ai-integration as BusinessAi deploy Support';
const business = `context Documents {
  value ExtractionRequest { documentRef: String }
  slice ExtractFields {
    port via BusinessAi "ExtractDocumentFields@v1" using extractionRequest
    command ExtractFields { taskId: UUID id extractionRequest: ExtractionRequest }
    event FieldsExtracted { taskId: UUID id documentNumber: String portOutput }
    specification "Extraction completes" { when ExtractFields then FieldsExtracted }
  }
}
deployment Support { includes Documents }`;
const combined = [directory, ai, inference, business].join('\n');
const aiUse = 'provider aiOperation from Documents.ExtractFields {}';
const inferenceUse = 'provider inferenceBinding from ModelInference.DefineBinding {}';

function build(source: string) {
  const model = parseMedol(source);
  assert.deepEqual(model.diagnostics, []);
  assert.deepEqual(analyzeFieldLineage(model).diagnostics, []);
  return modelToCodegenModel(model);
}

test('directory is opt-in in all eight combinations and does not take over the legacy AI port', () => {
  for (let mask = 0; mask < 8; mask++) {
    const model = build([
      ...[directory, ai, inference].filter((_, i) => mask & (1 << i)),
      mask & 2 ? business : 'context Documents {}'
    ].join('\n'));
    const contract = model.modelIntegration;
    assert.equal(!!contract, !!(mask & 1));
    const local = contract?.deployments[0];
    assert.equal(!!local?.ai, (mask & 3) === 3);
    assert.equal(!!local?.inference, (mask & 5) === 5);
    assert.equal(model.slices.some(s => s.context === 'ModelInference'), !!(mask & 4));
    assert.equal(model.slices.some(s => s.context === 'ModelIntegration'), !!(mask & 1));
    if (mask & 2) {
      const port = model.slices.find(s => s.name === 'ExtractFields')!.aiPort;
      assert.deepEqual(port, {operation:'ExtractDocumentFields@v1', input:'extractionRequest', invocationId:'taskId', completionEvent:'FieldsExtracted'});
      if (local) assert.deepEqual(local.ai?.ports, [{context:'Documents', command:'ExtractFields', ...port}]);
    }
  }
  assert.equal(build('context ModelIntegration {}').modelIntegration, undefined);
});

test('both immutable revision lifecycles and the health guard survive export', () => {
  const model = build(directory);
  assert.equal(model.slices.length, 10);
  assert.equal(model.concepts.length, 2);
  assert.equal(model.slices.flatMap(s => s.readmodels).length, 3);
  for (const name of ['ModelServiceRevision','RemoteModelRevision']) {
    const transitions = model.transitions.filter(t => t.owner.name === name && t.to);
    assert.deepEqual(transitions.map(t => [t.from, t.to]), [[undefined,'Draft'], ['Draft','Published'], ['Published','Retired']]);
    const define = model.slices.find(s => s.name === 'Define' + name)!;
    assert(define.specifications.some(s => s.expressions?.some(e => e.startsWith('unique ('))));
    for (const action of ['Published','Retired']) {
      const event = model.slices.flatMap(s => s.events).find(e => e.name === name + action)!;
      assert.deepEqual(event.fields.map(f => f.name), define.events[0].fields.map(f => f.name));
      for (const f of event.fields.slice(1)) assert.deepEqual(f.source?.from, [name + 'Defined.' + f.name]);
    }
  }
  const health = model.transitions.find(t => t.command?.name === 'CheckModelServiceHealth')!;
  assert.equal(health.from, 'Published');
  assert.equal(health.to, undefined);
  const check = model.slices.find(s => s.name === 'CheckModelServiceHealth')!;
  assert(check.commands[0].port);
  assert(check.events[0].fields.slice(1).every(f => f.portOutput));
});

test('service and model contracts keep deployment credentials and caller schemas out of route snapshots', () => {
  const m = build(directory);
  assert.deepEqual(m.valueTypes.find(t => t.name === 'ModelAction')?.values, ['Invoke','Submit','Observe','Cancel','Health','Stream','Warmup']);
  const snapshot = m.valueTypes.find(t => t.name === m.modelIntegration!.snapshotType)!;
  const fields = snapshot.fields.map(f => f.name);
  for (const k of ['serviceRevisionId','modelRevisionId','routeDigest','submissionAction','supportsLookupByCallId']) assert(fields.includes(k));
  for (const k of ['baseUrl','credentialRef','token','schemaDigest','executionMode','instructions']) assert(!fields.includes(k));
  const service = m.slices.find(s => s.name === 'DefineModelServiceRevision')!;
  const endpoint = service.commands[0].fields.find(f => f.name === 'endpoints')!;
  assert.equal(endpoint.type, 'ModelEndpoint');
  assert.equal(endpoint.cardinality, 'Multiple');
  assert(!m.slices.flatMap(s => s.readmodels).some(r => r.fields.some(f => f.name === 'credentialRef')));
  const remote = m.slices.find(s => s.name === 'DefineRemoteModelRevision')!;
  assert.deepEqual(remote.commands[0].fields.find(f => f.name === 'serviceRevisionId')?.source?.from, ['ModelServiceCatalog.serviceRevisionId']);
  assert.deepEqual(remote.events[0].fields.filter(f => f.portOutput).map(f => f.name),
    ['serviceKey','serviceRevision','adapterKey','configDigest','routeDigest']);
});

test('inference binding reuses the existing decision and separates business fields from route fields', () => {
  const m = build(combined);
  const entry = m.modelIntegration!.deployments[0];
  assert.equal(entry.name, 'Support');
  assert.equal(entry.ai?.callId, 'invocationId');
  assert.deepEqual(entry.ai?.actions.externalAgent, ['Submit','Observe']);
  const binding = entry.inference!;
  assert.equal(binding.callId, 'attemptId');
  assert.equal(binding.modes.ASYNC.requiresLookupByCallId, true);
  assert.deepEqual(binding.modes.ASYNC.requires, ['Observe']);
  assert.deepEqual(binding.inputs, ['capabilityId','modelRevisionId','revision','executionMode','timeoutSeconds','maxAttempts']);
  const define = m.slices.find(s => s.name === binding.command)!;
  assert.equal(define.events[0].name, binding.event);
  const manual = define.commands[0].fields.filter(f => !f.generated).map(f => f.name);
  assert.deepEqual(new Set([...binding.inputs.filter(k => k !== 'modelRevisionId'), ...binding.fromCapability, ...binding.fromRoute]), new Set(manual));
  for (const name of binding.snapshotEvents) assert(m.slices.some(s => s.events.some(e => e.name === name)));
  assert.deepEqual(m.slices.find(s => s.name === 'CreateInferenceTask')!.commands[0].fields.filter(f => !f.generated).map(f => f.name),
    ['requestId','operation','inputJson']);
});

test('explicit declarations restrict consumers and use the AI execution deployment, not the marker', () => {
  const selected = build(combined + '\nextend Models { ' + aiUse + ' }').modelIntegration!.deployments[0];
  assert(selected.ai);
  assert.equal(selected.inference, undefined);
  const split = build(combined.replace('deployment Support', 'deployment Other'));
  assert.equal(split.modelIntegration!.deployments[0].ai, undefined);
  assert(split.slices.find(s => s.name === 'ExtractFields')?.aiPort);
  assert(build(combined.replace(ai, ai.replace('Support','Other'))).modelIntegration!.deployments[0].ai);
  assert.equal(build(combined.replace(inference, inference.replace('Support','Other'))).modelIntegration!.deployments[0].inference, undefined);
});

test('invalid links fail validation and direct export', () => {
  for (const source of [
    combined.replace('deployment Support','deployment Other') + '\nextend Models { ' + aiUse + ' }',
    combined.replace(inference, inference.replace('Support','Other')) + '\nextend Models { ' + inferenceUse + ' }',
    combined + '\nextend Models { ' + aiUse + aiUse + ' }',
    combined + '\nextend Models { provider aiOperation from Documents.FieldsExtracted {} }',
    combined + '\nextend Wrong { ' + aiUse + ' }',
    combined + '\nextend Models { provider other {} }',
    combined + '\nextend Models { provider aiOperation from Documents.ExtractFields { token secret } }',
    directory + '\ncontext ModelInference {}\nextend Models { ' + inferenceUse + ' }',
    directory + '\nimport tenant-management deploy Support'
  ]) {
    const model = parseMedol(source);
    assert.match(model.diagnostics.join('\n'), /ModelIntegration:/);
    assert.throws(() => modelToCodegenModel(model), /ModelIntegration:/);
  }
});

test('documented imports parse through file loader and editor with equivalent contracts', () => {
  const doc = readFileSync(new URL('../../docs/builtin-contexts/model-integration.md', import.meta.url), 'utf8');
  const examples = [...doc.matchAll(/\x60{3}medol\n([\s\S]*?)\x60{3}/g)];
  assert.equal(examples.length, 3);
  for (const [,source] of examples) {
    const parsed = parseMedolFile('example.medol', {readFile: () => source, resolveImport: (_,path) => path});
    assert.deepEqual(parsed.diagnostics, []);
    assert.deepEqual(modelToCodegenModel(parsed).modelIntegration, build(source).modelIntegration);
  }
  const all = build(examples[1][1]).modelIntegration!.deployments[0];
  assert(all.ai && all.inference);
  const both = build(examples[2][1]).modelIntegration!.deployments[0];
  assert(both.streaming && both.inference && !both.ai);
});

test('optional streaming declarations follow both immutable revisions into their catalogs', () => {
  const m = build(combined);
  for (const [revision, catalog, field, type] of [
    ['ModelServiceRevision', 'ModelServiceCatalog', 'streamingTransport', 'ModelStreamingTransport'],
    ['RemoteModelRevision', 'RemoteModelCatalog', 'streamingCapabilities', 'ModelStreamingCapabilities']
  ]) {
    const command = m.slices.find(s => s.name === 'Define' + revision)!.commands[0];
    const events = ['Defined', 'Published', 'Retired'].map(suffix =>
      m.slices.flatMap(s => s.events).find(e => e.name === revision + suffix)!);
    const view = m.slices.flatMap(s => s.readmodels).find(r => r.name === catalog)!;
    for (const owner of [command, ...events, view]) {
      const declaration = owner.fields.find(f => f.name === field)!;
      assert.equal(declaration.type, type);
      assert.equal(declaration.optional, true);
      assert.equal(declaration.cardinality, 'Single');
    }
    assert.deepEqual(view.fields.find(f => f.name === field)?.source?.from,
      events.map(e => e.name + '.' + field));
  }
});

test('streaming transport, model limits and frozen route stay separate from task execution', () => {
  const m = build(directory);
  const fields = (name: string) => m.valueTypes.find(t => t.name === name)!.fields;
  assert.deepEqual(m.valueTypes.find(t => t.name === 'ModelTransportProtocol')?.values,
    ['HTTP', 'GRPC', 'WEBSOCKET']);
  const transport = fields('ModelStreamingTransport');
  assert.deepEqual(transport.filter(f => f.optional).map(f => f.name), ['nativeStreamPath', 'warmupPath']);
  assert.deepEqual(transport.filter(f => !f.optional).map(f => f.name),
    ['transportProtocol', 'connectionTimeoutSeconds', 'maxConcurrentStreams']);
  const capabilities = fields('ModelStreamingCapabilities');
  assert.deepEqual(capabilities.filter(f => f.type === 'Boolean').map(f => f.name), [
    'supportsRepeatedUnary', 'supportsNativeStreaming', 'supportsCancellation',
    'supportsResume', 'supportsStatefulInference', 'warmupRequired'
  ]);
  assert.deepEqual(capabilities.filter(f => f.type === 'Int').map(f => f.name),
    ['maxInFlightFrames', 'maxBatchSize']);
  assert.deepEqual(capabilities.filter(f => f.type === 'String' && f.cardinality === 'Multiple').map(f => f.name),
    ['inputFormats', 'outputFormats']);
  const snapshot = fields('ModelStreamingRouteSnapshot');
  assert.deepEqual(snapshot.map(f => f.name), [
    'serviceRevisionId', 'modelRevisionId', 'routeDigest', 'modelVersion', 'adapterKey',
    'transportProtocol', 'maxConcurrentStreams', 'streamingCapabilities', 'reportsActualVersion', 'submissionAction'
  ]);
  assert.equal(snapshot.find(f => f.name === 'streamingCapabilities')?.type, 'ModelStreamingCapabilities');
  assert.equal(m.modelIntegration!.snapshotType, 'ModelRouteSnapshot');
  assert(!fields('ModelRouteSnapshot').some(f => f.type.startsWith('ModelStreaming')));
});

const streaming = 'import model-streaming-inference as Streaming deploy Support';
const streamingUse = 'provider streamingBinding from ModelStreamingInference.DefineStreamingBinding {}';

test('streaming directory entry is local, optional and independently selectable', () => {
  assert.equal(build(streaming).modelIntegration, undefined);
  assert.equal(build(combined).modelIntegration!.deployments[0].streaming, undefined);
  const source = streaming + '\n' + combined;
  const all = build(source).modelIntegration!.deployments[0];
  assert(all.ai && all.inference && all.streaming);
  const only = build(source + '\nextend Models { ' + streamingUse + ' }').modelIntegration!.deployments[0];
  assert.deepEqual(only, {name: 'Support', streaming: all.streaming});
  const legacy = build(source + '\nextend Models { ' + inferenceUse + ' }').modelIntegration!.deployments[0];
  assert.deepEqual(legacy, {name: 'Support', inference: all.inference});
  const split = build(directory + '\n' + streaming.replace('Support', 'Other'));
  assert.deepEqual(split.modelIntegration!.deployments, [{name: 'Support'}]);
});

test('streaming contract resolves real binding fields, route limits, modes and snapshot events', () => {
  const m = build(directory + '\n' + streaming);
  const binding = m.modelIntegration!.deployments[0].streaming!;
  assert.equal(binding.entry, 'DefineIntegratedStreamingBinding');
  const define = m.slices.find(s => s.context === binding.context && s.commands.some(c => c.name === binding.command))!;
  assert.equal(define.events[0].name, binding.event);
  assert.deepEqual(binding.snapshotEvents, [binding.event, 'StreamingBindingActivated', 'StreamingBindingDisabled', 'StreamingBindingSwitched', 'StreamingBindingRetired', 'StreamingBindingRevoked', 'StreamingInferenceSessionCreated']);
  for (const event of binding.snapshotEvents) {
    assert(m.slices.some(s => s.context === binding.context && s.events.some(e => e.name === event)));
  }
  assert.deepEqual(define.events[0].fields.filter(f => f.portOutput).map(f => f.name), [...binding.fromCapability, ...binding.routeOutputs]);
  assert.deepEqual([...binding.inputs.filter(k => k !== 'modelRevisionId'), ...binding.fromRoute].sort(),
    define.commands[0].fields.filter(f => !f.generated).map(f => f.name).sort());
  assert.equal(binding.snapshotType, 'ModelStreamingRouteSnapshot');
  assert(m.valueTypes.some(t => t.name === binding.snapshotType));
  assert(binding.requiresActualVersion);
  const caps = m.valueTypes.find(t => t.name === 'ModelStreamingCapabilities')!.fields;
  const actions = m.valueTypes.find(t => t.name === 'ModelAction')!.values!;
  assert(actions.includes(binding.warmupAction));
  for (const limit of binding.boundedByCapabilities) assert(caps.some(f => f.name === limit && f.type === 'Int'));
  assert.deepEqual(Object.keys(binding.modes), m.valueTypes.find(t => t.name === 'StreamingExecutionMode')!.values);
  for (const mode of Object.values(binding.modes)) {
    assert(caps.some(f => f.name === mode.capability && f.type === 'Boolean'));
    assert(mode.submissionActions.every(action => actions.includes(action)));
  }
  assert.deepEqual(binding.modes.REPEATED_UNARY.submissionActions, ['Invoke']);
  assert.deepEqual(binding.modes.NATIVE_STREAM.submissionActions, ['Stream']);
});

test('streaming declarations reject missing, spoofed, remote or malformed providers before export', () => {
  const source = directory + '\n' + streaming + '\nextend Models { ' + streamingUse + ' }';
  for (const invalid of [
    source.replace(directory, ''), source.replace(streaming, ''),
    source.replace(streaming, 'context ModelStreamingInference {}'),
    source.replace(streaming, streaming.replace('Support', 'Other')),
    source.replace('extend Models', 'extend Streaming'),
    source.replace('DefineStreamingBinding', 'StreamingBindingDefined'),
    source.replace('DefineStreamingBinding', 'DefineBinding'),
    source.replace(streamingUse, streamingUse + ' ' + streamingUse),
    source.replace('{}', '{ token secret }')
  ]) {
    const model = parseMedol(invalid);
    assert.match(model.diagnostics.join('\n'), /ModelIntegration:/);
    assert.throws(() => modelToCodegenModel(model), /ModelIntegration:/);
  }
});

test('streaming catalogs preserve immutable snapshots and independent lifecycles without a directory', () => {
  const m = build(streaming);
  assert.equal(m.modelIntegration, undefined);
  assert.equal(m.slices.length, 41);
  for (const [concept, paths, events] of [
    ['StreamingCapability', ['->Draft','Draft->Enabled','Disabled->Enabled','Enabled->Disabled'], ['Defined','Enabled','Disabled']],
    ['StreamingBinding', ['->Draft','Draft->Active','Active->Disabled','Active->Retired','Active->Retired','Active->Revoked','Disabled->Revoked','Retired->Revoked'], ['Defined','Activated','Disabled','Switched','Retired','Revoked']]
  ] as const) {
    const transitions = m.transitions.filter(t => t.owner.name === concept && t.to);
    assert.deepEqual(transitions.flatMap(t => (t.fromStates ?? [t.from ?? '']).map(from => from + '->' + t.to)).sort(), [...paths].sort());
    const snapshots = events.map(action => m.slices.flatMap(s => s.events).find(e => e.name === concept + action)!);
    const catalog = m.slices.flatMap(s => s.readmodels).find(r => r.name === concept + 'Catalog')!;
    const shape = snapshots[0].fields.map(f => [f.name, f.type]);
    for (const e of snapshots.slice(1)) {
      assert.deepEqual(e.fields.filter(f => f.name !== 'replacementBindingId').map(f => [f.name, f.type]), shape);
      for (const f of e.fields.filter(f => f.name !== 'replacementBindingId')) assert.deepEqual(f.source?.from, [concept + 'Defined.' + f.name]);
    }
    assert.deepEqual(catalog.fields.filter(f => f.name !== 'state' && f.name !== 'replacementBindingId').map(f => [f.name, f.type]), shape);
    for (const f of catalog.fields.filter(f => f.name !== 'state' && f.name !== 'replacementBindingId')) {
      assert.deepEqual(f.source?.from, snapshots.map(e => e.name + '.' + f.name));
    }
  }
  const definition = m.slices.find(s => s.name === 'DefineStreamingCapability')!;
  assert.deepEqual(definition.events[0].fields.filter(f => f.portOutput).map(f => f.name), ['schemaDigest']);
  assert.deepEqual(definition.commands[0].fields.filter(f => !f.generated).map(f => f.name),
    ['operation','inputSchema','outputSchema','inputFormat','outputFormat','processingMode','correlationMode','allowsFrameSkipping','continuity','allowsRestart','allowsResume']);
  assert.deepEqual(m.slices.find(s => s.name === 'DefineStreamingBinding')!.commands[0].fields
    .find(f => f.name === 'capabilityId')?.source?.from, ['StreamingCapabilityCatalog.capabilityId']);
});

test('streaming sessions pin an authorized binding and fence control acknowledgements', () => {
  const m = build(['import data-access',directory,streaming].join('\n'));
  const edges = m.transitions.filter(t => t.owner.name === 'StreamingInferenceSession');
  const sources = (to: string) => edges.filter(t => t.to === to).flatMap(t => t.fromStates ?? [t.from]);
  assert.deepEqual(sources('Running'), ['Starting','Resuming','Reconnecting']);
  assert.deepEqual(sources('Stopping'), ['Created','Allocating','Ready','Starting','Running','Pausing','Paused','Resuming','Reconnecting']);
  assert.deepEqual(sources('Failed'), [...sources('Stopping'),'Stopping']);
  assert.deepEqual(sources('Released'), ['Stopped','Failed']);
  assert(!edges.some(t => (t.fromStates ?? [t.from]).includes('Released')));
  const create = m.slices.find(s => s.name === 'CreateStreamingInferenceSession')!;
  assert.deepEqual(create.commands[0].fields.filter(f => !f.generated).map(f => f.name),
    ['requestId','streamId','capabilityId']);
  for (const name of ['callerScope','bindingId','bindingRevision','schemaDigest','modelVersion','streamPolicy','createdAt']) {
    assert(create.events[0].fields.find(f => f.name === name)?.portOutput);
  }
  for (const t of edges.filter(t => t.from)) {
    const slice = m.slices.find(s => s.name === t.command?.name)!;
    const fields = slice.events[0].fields;
    assert.deepEqual(fields.find(f => f.name === 'controlRevision')?.source?.calculation, {kind:'increment',by:1});
    assert.equal(fields.some(f => f.name === 'streamEpoch'), t.to === 'Resuming' || t.to === 'Reconnecting');
    if (t.to !== 'Allocating') {
      assert(slice.specifications.some(s => s.expressions?.includes(
        'assert ' + slice.name + '.expectedRevision == StreamingInferenceSession.controlRevision')));
    }
  }
  for (const name of ['StreamingSessionList','StreamingSessionDetail']) {
    const view = m.slices.find(s => s.name === name)!.readmodels[0];
    assert.equal(view.accessPolicy,'StreamingOwnerAccess');
    for (const field of ['sessionId','controlRevision','callerScope']) {
      assert.equal(view.fields.find(f => f.name === field)?.source?.from?.length,15);
    }
  }
});

test('stream allocations fence workers, preserve lease revisions and isolate owner telemetry', () => {
  const model = build(['import data-access', streaming].join('\n'));
  assert.deepEqual(model.valueTypes.find(t => t.name === 'StreamTerminationStatus')?.values,
    ['DRAINED','TERMINATED','PENDING','UNKNOWN']);
  assert.deepEqual(model.valueTypes.find(t => t.name === 'StreamExecutionReference')?.fields?.map(f => f.name),
    ['executionId','remoteExecutionId','allocationEpoch']);
  assert.deepEqual(model.valueTypes.find(t => t.name === 'StreamServingIdentity')?.fields?.map(f => f.name),
    ['servingWorkerId', 'servingWorkerEpoch', 'authorizationGeneration', 'executionGeneration']);
  const edges = model.transitions.filter(t => t.owner.name === 'StreamAllocation');
  const sources = (to: string) => edges.filter(t => t.to === to).flatMap(t => t.fromStates ?? [t.from]);
  assert.deepEqual(sources('Granted'), ['Requested']);
  assert.deepEqual(sources('Rejected'), ['Requested']);
  assert.deepEqual(sources('Expired'), ['Granted','Active','Releasing']);
  assert.deepEqual(sources('Released'), ['Releasing']);
  assert.deepEqual(sources('Reclaimed'), ['Expired']);
  assert(!edges.some(t => (t.fromStates ?? [t.from]).some(state => ['Rejected','Released','Reclaimed'].includes(state ?? ''))));
  const slices = model.slices.filter(s => s.concepts?.includes('StreamAllocation'));
  assert.equal(slices.length, 13);
  for (const s of slices.filter(s => s.commands[0]?.fields.some(f => f.name === 'workerId') && s.name !== 'GrantStreamAllocation')) {
    const checks = s.specifications.flatMap(spec => spec.expressions ?? []);
    for (const name of ['sessionId','workerId','allocationEpoch']) {
      assert(checks.includes('assert ' + s.name + '.' + name + ' == StreamAllocation.' + name));
    }
    if (['RenewStreamLease','ExpireStreamAllocation'].includes(s.name)) {
      assert(checks.includes('assert ' + s.name + '.expectedLeaseRevision == StreamAllocation.leaseRevision'));
    }
  }
  const renewal = slices.find(s => s.name === 'RenewStreamLease')!.events[0];
  assert.deepEqual(renewal.fields.find(f => f.name === 'leaseRevision')?.source?.calculation, {kind:'increment',by:1});
  for (const [name,field,type] of [['StreamAllocationStatus','checkpoint','StreamCheckpoint'],
    ['StreamingInferenceMetrics','metrics','StreamMetricsWindow']]) {
    const view = slices.find(s => s.name === name)!.readmodels[0];
    assert.equal(view.accessPolicy,'StreamingOwnerAccess');
    assert.equal(view.fields.find(f => f.name === field)?.type,type);
    assert(view.fields.some(f => f.name === 'callerScope'));
  }
});

test('stream supervision pins source, execution, route, recovery and server time across exports', () => {
  for (const source of [streaming, [directory, streaming].join('\n')]) {
    const model = build(source);
    const slice = (name: string) => model.slices.find(s => s.name === name)!;
    const creation = slice('CreateStreamingInferenceSession').events[0].fields;
    for (const name of ['sourceIdentity','routeDigest','streamPolicy']) {
      assert(creation.find(f => f.name === name)?.portOutput);
    }
    for (const cmd of ['ConfirmSessionReady','ConfirmStreamingSessionStarted','ConfirmStreamingSessionPaused',
      'ConfirmStreamingSessionResumed','BeginStreamReconnection','ConfirmStreamReconnected','ConfirmStreamingSessionStopped']) {
      const {commands,events} = slice(cmd);
      assert(commands[0].fields.find(f => f.name === 'stateEnteredAt')?.generated);
      for (const item of [commands[0],events[0]]) {
        assert.equal(item.fields.find(f => f.name === 'execution')?.type,'StreamExecutionIdentity');
        assert.equal(item.fields.some(f => f.type === 'StreamExecutionEvidence'),
          ['ConfirmStreamingSessionStarted','ConfirmStreamingSessionResumed','ConfirmStreamReconnected'].includes(cmd));
      }
    }
    const type = (name: string) => model.valueTypes.find(t => t.name === name)!;
    assert.deepEqual(type('StreamRecoveryMode').values,['RESTART','RESUME','FAIL']);
    assert.equal(type('StreamTimeoutPolicy').fields.length,7);
    assert(type('StreamCheckpoint').fields.some(f => f.type === 'StreamRecoveryCheckpoint' && f.optional));
    const detail = slice('StreamingSessionDetail').readmodels[0];
    assert.equal(detail.fields.find(f => f.name === 'stateEnteredAt')?.source?.from?.length,15);
  }
});

test('resource requests carry the pinned scope and telemetry uses independent server clocks', () => {
  const m = build([directory, streaming].join('\n'));
  const slice = (name: string) => m.slices.find(s => s.name === name)!;
  for (const name of ['capacityScope','resources']) {
    assert(slice('CreateStreamingInferenceSession').events[0].fields.find(f => f.name === name)?.portOutput);
    assert.deepEqual(slice('RequestSessionAllocation').events[0].fields.find(f => f.name === name)?.source?.from,
      ['StreamingInferenceSessionCreated.' + name]);
    assert.deepEqual(slice('RequestStreamAllocation').commands[0].fields.find(f => f.name === name)?.source?.from,
      ['SessionAllocationRequested.' + name]);
    assert.deepEqual(slice('StreamAllocationStatus').readmodels[0].fields.find(f => f.name === name)?.source?.from,
      ['StreamAllocationRequested.' + name]);
  }
  assert.equal(slice('GrantStreamAllocation').events[0].fields.find(f => f.name === 'grant')?.type,'StreamResourceGrant');
  assert.deepEqual(slice('StreamingBindingCatalog').readmodels[0].fields.find(f => f.name === 'replacementBindingId')?.source?.from,
    ['StreamingBindingSwitched.replacementBindingId']);
  assert.deepEqual(m.valueTypes.find(t => t.name === 'StreamContinuityRequirement')?.values,
    ['INDEPENDENT','GAP_TOLERANT','CONTIGUOUS']);
  for (const [cmd,field] of [['RecordStreamCheckpoint','checkpointRecordedAt'],['RecordStreamingMetrics','metricsRecordedAt']]) {
    assert(slice(cmd).commands[0].fields.find(f => f.name === field)?.generated);
    assert(slice(cmd).events[0].fields.some(f => f.name === field));
  }
});
