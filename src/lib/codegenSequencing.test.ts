import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMedol } from './dslParser';
import { modelToCodegenModel, validateCodegenSequencing, type CodegenModel } from './codegenModel';

function compile(text: string) {
  const parsed = parseMedol(text);
  assert.deepEqual(parsed.diagnostics, []);
  return modelToCodegenModel(parsed);
}

const publishers = `
context North { slice Publish { event Started { item: UUID id other: UUID } } }
context South { slice Publish { event Started { targetId: UUID id } } }
`;
function projection(declaration = '') {
  return compile(publishers + `context Reader {
    slice Project {
      readmodel Rows[] {
        subscribe South.Started subscribe North.Started
        row: UUID id from South.Started.targetId, North.Started.item
        ${declaration}
      }
    }
  }`);
}
const rows = (model: CodegenModel) => model.slices.at(-1)!.readmodels[0];

test('inferred and explicit projections share canonical bindings independent of subscription order', () => {
  for (const declaration of ['', 'sequence by row']) {
    const model = projection(declaration);
    const [north, south] = model.slices.map(s => s.events[0]);
    assert.deepEqual(rows(model).sequencing, {
      version: 1, mode: 'KEYED', origin: declaration ? 'EXPLICIT' : 'PROJECTION_ID',
      target: {context: 'Reader', name: 'Rows', field: 'row'},
      bindings: [
        {eventId: north.id, context: 'North', event: 'Started', path: ['item'], type: 'UUID'},
        {eventId: south.id, context: 'South', event: 'Started', path: ['targetId'], type: 'UUID'}
      ]
    });
    assert.deepEqual(validateCodegenSequencing(JSON.parse(JSON.stringify(model)), true), []);
  }
});

test('explicit automation targets a proven shared command ID and never infers automation policies', () => {
  const model = compile(publishers + `context Reader { slice Work {
    automation A { on North.Started sequence by North.Started.item emits Apply }
    automation B { on South.Started sequence by South.Started.targetId emits Apply }
    automation C { on North.Started }
    command Apply { row: UUID id from North.Started.item, South.Started.targetId }
  } }`);
  const [a,b,c] = model.slices.at(-1)!.processors;
  for (const consumer of [a,b]) {
    const policy = consumer.sequencing;
    assert(policy?.mode === 'KEYED');
    assert.equal(policy.origin, 'EXPLICIT');
    assert.deepEqual(policy.target, {context: 'Reader', name: 'Apply', field: 'row'});
  }
  assert(!('sequencing' in c));
  assert.deepEqual(validateCodegenSequencing(model).map(r => r.name), ['C']);
  assert.throws(() => validateCodegenSequencing(model, true), /Reader.C/);
});

test('serial takes precedence and carries no target or bindings', () => {
  const model = projection('sequence serial');
  assert.deepEqual(rows(model).sequencing, {version: 1, mode: 'SERIAL', origin: 'EXPLICIT'});
  Object.assign(rows(model).sequencing!, {bindings: []});
  assert.throws(() => validateCodegenSequencing(model), /serial policy/);
});

test('incomplete, optional, generated or composite keys never receive a partial inferred policy', () => {
  for (const id of ['row: UUID id from North.Started.item', 'row: UUID id from North.Started.item, South.Started.targetId other: UUID id from North.Started.other',
    'row: UUID id generated', 'row: UUID? id from North.Started.item, South.Started.targetId']) {
    const model = compile(publishers + `context Reader { slice Project { readmodel Rows {
      subscribe South.Started subscribe North.Started ${id}
    } } }`);
    assert.equal(rows(model).sequencing, undefined);
    assert.equal(validateCodegenSequencing(model).length, 1);
  }
});

test('invalid explicit declarations cannot fall back to projection inference during direct export', () => {
  const parsed = parseMedol(publishers + `context Reader { slice Project { readmodel Rows {
    subscribe North.Started row: UUID id from North.Started.item sequence by other
  } } }`);
  assert.throws(() => modelToCodegenModel(parsed), /single id/);
});

test('standalone consumers retain dependencies, resolved sources and serial policies', () => {
  const model = compile(publishers + `context Reader {
    readmodel Rows { subscribe North.Started row: UUID id from North.Started.item sequence by row }
    automation A { on South.Started sequence serial }
  }`);
  const [projection, automation] = model.contexts.at(-1)!.standaloneElements!;
  assert.equal(projection.sequencing?.mode, 'KEYED');
  assert.equal(automation.sequencing?.mode, 'SERIAL');
  assert.deepEqual(validateCodegenSequencing(model, true), []);
});

test('legacy JSON remains unchanged and unverified', () => {
  const model = projection();
  delete rows(model).sequencing;
  const before = JSON.stringify(model);
  assert.equal(validateCodegenSequencing(model).length, 1);
  assert.equal(JSON.stringify(model), before);
});

test('external JSON rejects invalid policies, missing, duplicate, extra and forged bindings', () => {
  const fixture = projection();
  for (const change of [
    (m: CodegenModel) => Object.assign(rows(m).sequencing!, {version: 2}),
    (m: CodegenModel) => Object.assign(rows(m).sequencing!, {origin: 'OTHER'}),
    (m: CodegenModel) => Object.assign(rows(m).sequencing!, {mode: 'OTHER'}),
    (m: CodegenModel) => Object.assign(rows(m).sequencing!, {target: {name: 'Other'}}),
    (m: CodegenModel) => rows(m).dependencies.pop(),
    (m: CodegenModel) => rows(m).dependencies[0].context = 'Unknown',
    (m: CodegenModel) => rows(m).fields[0].source!.eventRefs!.pop(),
    (m: CodegenModel) => rows(m).fields[0].source!.eventRefs![0].members = ['other'],
    (m: CodegenModel) => m.slices[0].events[0].fields[0].optional = true,
    (m: CodegenModel) => rows(m).sync = true,
    (m: CodegenModel) => m.slices[0].events[0].sequencing = rows(m).sequencing
  ]) {
    const model = structuredClone(fixture);
    change(model);
    assert.throws(() => validateCodegenSequencing(model), /sequencing/);
  }
  for (const mutation of ['missing','duplicate','extra','eventId','context','event','path','type']) {
    const model = structuredClone(fixture);
    const policy = rows(model).sequencing!;
    assert(policy.mode === 'KEYED');
    const b = policy.bindings;
    if (mutation === 'missing') b.pop();
    else if (mutation === 'extra') b.push({...b[0], eventId: 'unknown'});
    else if (mutation === 'duplicate') b[1] = b[0];
    else Object.assign(b[0], {[mutation]: mutation === 'path' ? ['other'] : 'wrong'});
    assert.throws(() => validateCodegenSequencing(model), /bindings/, mutation);
  }
});

test('an ambiguous short path cannot be made valid by supplying a resolved event ID', () => {
  const model = projection();
  const source = rows(model).fields[0].source!;
  source.from[0] = 'Started.targetId';
  source.eventRefs![0].path = source.from[0];
  assert.throws(() => validateCodegenSequencing(model), /projection ID source/);
});

test('automation without a proven target stays scoped to the event and verifies trigger identity', () => {
  const model = compile(publishers + `context Reader { slice Work {
    automation A { on North.Started sequence by North.Started.other emits Apply }
    command Apply { row: UUID id from North.Started.item }
  } }`);
  const item = model.slices.at(-1)!.processors[0];
  const policy = item.sequencing!;
  assert(policy.mode === 'KEYED');
  assert.deepEqual(policy.target, {context: 'North', name: 'Started', field: 'other'});
  assert.deepEqual(validateCodegenSequencing(model), []);
  item.metadata!.on = 'South.Started';
  assert.throws(() => validateCodegenSequencing(model), /trigger/);
});

test('inferred contracts cannot be reused for a projection extension or a different context', () => {
  const model = projection();
  const item = rows(model);
  item.projectionExtension = {capability: 'system-notification', role: 'summary', batchEventId: 'batch'};
  assert.throws(() => validateCodegenSequencing(model), /special projection/);
  delete item.projectionExtension;
  item.modelContext = 'North';
  assert.throws(() => validateCodegenSequencing(model), /consumer context/);
});
