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
  assert.deepEqual(m.valueTypes.find(t => t.name === 'ModelAction')?.values, ['Invoke','Submit','Observe','Cancel','Health']);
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
  assert.equal(examples.length, 2);
  for (const [,source] of examples) {
    const parsed = parseMedolFile('example.medol', {readFile: () => source, resolveImport: (_,path) => path});
    assert.deepEqual(parsed.diagnostics, []);
    assert.deepEqual(modelToCodegenModel(parsed).modelIntegration, build(source).modelIntegration);
  }
  const all = build(examples[1][1]).modelIntegration!.deployments[0];
  assert(all.ai && all.inference);
});
