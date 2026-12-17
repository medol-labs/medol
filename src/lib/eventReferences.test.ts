import assert from 'node:assert/strict';
import test from 'node:test';
import {parseMedol} from './dslParser';
import {analyzeFieldLineage} from './fieldLineage';
import {modelToCodegenModel} from './codegenModel';

const publisher = (name: string) => `context ${name} {
  value Payload { label: String }
  slice Register {
    startsLifecycle
    command Start${name} { itemId: UUID id payload: Payload }
    event Started { itemId: UUID id payload: Payload }
  }
  concept ${name}Item { slice Register }
}`;
const publications = publisher('North') + publisher('South');
const consume = (body: string) => `context Monitor { slice Record { ${body} } }`;

test('qualified reactions, automation and projection paths bind distinct event identities', () => {
  const input = consume(`
    reactsTo North.Started
    reactsTo South.Started
    automation Forward { on North.Started on South.Started emits Record }
    command Record {
      itemId: UUID id from North.Started.itemId, South.Started.itemId
      label: String from North.Started.payload.label, South.Started.payload.label
    }
    readmodel Records[] {
      itemId: UUID id from North.Started.itemId, South.Started.itemId
      received: DateTime from North.Started.metadata.timestamp
      subscribe South.Started
      subscribe North.Started
    }
  `);
  for (const owners of [publications, publisher('South') + publisher('North')]) {
    const model = parseMedol(owners + input);
    assert.deepEqual(model.diagnostics, []);
    const result = modelToCodegenModel(model);
    const ids = new Map(result.slices.flatMap(s => s.events.map(e => [s.context, e.id] as const)));
    const record = result.slices.at(-1)!;
    for (const consumer of [record.readmodels[0], record.processors[0]]) {
      const deps = consumer.dependencies.filter(d => d.elementType === 'EVENT');
      assert.equal(deps.length, 2);
      for (const dep of deps) assert.equal(dep.id, ids.get(dep.context!));
    }
    const refs = record.commands[0].fields[1].source?.eventRefs;
    assert.deepEqual(refs?.map(r => r.id), [ids.get('North'), ids.get('South')]);
    assert.deepEqual(refs?.[1].members, ['payload', 'label']);
    assert.equal(record.readmodels[0].fields[1].source?.eventRefs?.[0].id, ids.get('North'));
  }
});

test('short references prefer local events and uniquely resolved alternate spellings share targets', () => {
  const local = publisher('North').replace('concept NorthItem', 'slice Show { readmodel Show[] { itemId: UUID id from Started.itemId subscribe Started } } concept NorthItem');
  const result = modelToCodegenModel(parseMedol(local + publisher('South')));
  assert.equal(result.slices[1].readmodels[0].dependencies[0].context, 'North');
  const model = parseMedol(publisher('North') + consume('reactsTo Started automation Notify { on North.Started emits Record } command Record { itemId: UUID }'));
  assert.deepEqual(model.diagnostics, []);
  assert.equal(model.edges.find(e => e.label === 'reactsTo')?.target, model.edges.find(e => e.label === 'triggers')?.target);
});

test('ambiguous and unknown event owners never silently fall back', () => {
  for (const body of ['reactsTo Started command Record {}', 'automation Copy { on Started emits Record } command Record {}', 'readmodel Records[] { subscribe Started }']) {
    const parsed = parseMedol(publications + consume(body));
    assert.match(parsed.diagnostics.join('\n'), /Ambiguous.*North\.Started.*South\.Started/);
  }
  const unknown = parseMedol(publisher('North') + consume('readmodel Entries[] { subscribe Missing.Started }'));
  assert.match(unknown.diagnostics.join('\n'), /Unresolved updates reference event Missing.Started/);
  for (const path of ['Started.itemId', 'Started.metadata.timestamp', 'South.Started.itemId', 'North.Started.payload.unknown']) {
    const model = parseMedol(publications + consume(`readmodel Entries[] { seen: DateTime from ${path} subscribe North.Started }`));
    assert(analyzeFieldLineage(model).diagnostics.some(d => d.severity === 'error'), path);
    assert.throws(() => modelToCodegenModel(model));
  }
});

test('scenario references resolve given and then against their own publishers', () => {
  const input = publisher('North') + publisher('South').replace('startsLifecycle', `
    reactsTo North.Started
    specification "Relay" {
      scenario "Forward" {
        given North.Started
        when StartSouth
        then South.Started
      }
    }`);
  const parsed = parseMedol(input);
  assert.deepEqual(parsed.diagnostics, []);
  const [north, south] = modelToCodegenModel(parsed).slices;
  const scenario = south.specifications[0];
  assert.equal(scenario.given[0].id, north.events[0].id);
  assert.equal(scenario.when[0].id, south.commands[0].id);
  assert(Array.isArray(scenario.then));
  assert.equal(scenario.then[0].id, south.events[0].id);
});
