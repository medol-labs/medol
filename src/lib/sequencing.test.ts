import assert from 'node:assert/strict';
import test from 'node:test';
import {parseMedol, parseMedolSources} from './dslParser';
import type {EmModel} from './model';

const publish = (name: string) => `context ${name} {
  slice Publish {
    event Started {
      itemId: UUID id
      other: UUID
      sequence: Long
      label: String
      optionalId: UUID?
      items: UUID[]
      flags: Boolean[]?
      flag: Boolean
    }
    event Finished { targetId: UUID id }
  }
}`;
const consumer = (body: string) => `context Receiver { slice Apply { ${body} } }`;
const parse = (body: string) => parseMedol(publish('North') + consumer(body));
function sequenceOf(model: EmModel, name: string) {
  return model.contexts.flatMap(context =>
    [...context.looseElements, ...context.slices.flatMap(s => s.elements)]).find(e => e.name === name)!.sequencing;
}
function keyed(model: EmModel, name: string) {
  assert.deepEqual(model.diagnostics, []);
  const sequence = sequenceOf(model, name);
  assert(sequence?.mode === 'KEYED');
  return sequence;
}

test('explicit keys bind local or qualified trigger fields with source provenance', () => {
  const model = parseMedolSources([
    {sourceName: 'north.medol', text: publish('North')},
    {sourceName: 'south.medol', text: publish('South')},
    {sourceName: 'consumer.medol', text: consumer(`automation Copy {
      on South.Started
      sequence by South.Started.itemId
      emits Apply
    } command Apply { itemId: UUID id from South.Started.itemId }`)}
  ]);
  const sequence = keyed(model, 'Copy');
  assert.equal(sequence.source, 'South.Started.itemId');
  assert.equal(sequence.sourceRange?.sourceName, 'consumer.medol');
  assert.equal(sequence.sourceRange?.start.line, 3);
  const source = model.contexts.find(c => c.name === 'South')!.slices[0].elements[0];
  assert.deepEqual(sequence.bindings, [{eventId: source.id, context: 'South', event: 'Started',
    field: 'itemId', type: 'UUID', sourceRange: source.fields[0].sourceRange}]);
  const local = parseMedol(publish('North') + publish('South').replace('slice Publish', `
    automation Copy { on South.Started sequence by Started.sequence }
    slice Publish`));
  assert.equal(keyed(local, 'Copy').bindings[0].context, 'South');
});

test('projection key covers each subscription once, preserving distinct same-name publishers', () => {
  const model = parseMedol(publish('North') + publish('South') + consumer(`
    readmodel Entries[] {
      sequence by entryId
      entryId: UUID id from North.Started.itemId, South.Started.other, North.Finished.targetId
      subscribe South.Started subscribe North.Started subscribe North.Finished
    }`));
  const seq = keyed(model, 'Entries');
  assert.deepEqual(seq.bindings.map(b => [b.context, b.event, b.field]), [
    ['North', 'Started', 'itemId'], ['South', 'Started', 'other'], ['North', 'Finished', 'targetId']
  ]);
  assert.equal(new Set(seq.bindings.map(b => b.eventId)).size, 3);
});

test('reactsTo and on resolve one identity; no declaration leaves the old model shape intact', () => {
  const model = parse(`reactsTo North.Started automation Copy { on Started sequence by Started.label }
    readmodel Rows { subscribe Started itemId: UUID id from Started.itemId }`);
  assert.deepEqual(keyed(model, 'Copy').bindings.map(b => b.type), ['String']);
  assert(!('sequencing' in model.contexts.at(-1)!.slices[0].elements[1]));
  const inferred = parse('reactsTo Finished readmodel View { sequence by rowId rowId: UUID id from Finished.targetId }');
  assert.equal(keyed(inferred, 'View').bindings[0].field, 'targetId');
});

test('serial supports event consumers including fan-out and multiple triggers', () => {
  const model = parse(`automation Copy { on Started for each Started.items as item sequence serial }
    automation Both { on Started on Finished sequence serial }
    readmodel View { subscribe Started sequence serial }`);
  assert.deepEqual(model.diagnostics, []);
  for (const name of ['Copy', 'Both', 'View']) assert.equal(sequenceOf(model, name)?.mode, 'SERIAL');
});

test('sequence and serial remain ordinary names in declarations, references and fields', () => {
  const model = parseMedol(`context sequence {
    slice serial { event sequence { serial: Long id } }
    slice Apply { readmodel serial { sequence: Long id from sequence.serial subscribe sequence sequence by sequence } }
  }`);
  assert.equal(keyed(model, 'serial').bindings[0].field, 'serial');
});

test('invalid sources and consumers produce diagnostics without partial bindings', () => {
  const cases: [string, RegExp][] = [
    ['automation A { sequence serial }', /requires an event/],
    ['automation A { on Started sequence serial sequence by Started.itemId }', /duplicate sequence/],
    ['readmodel A { subscribe Started sequence serial sequence serial }', /duplicate sequence/],
    ['sync readmodel A { sequence serial }', /sync projections/],
    ['readmodel todo Work {} automation A { on todo Work sequence serial }', /on todo/],
    ['automation A { on Started sequence by Finished.targetId }', /not a trigger/],
    ['automation A { on Started sequence by Missing.Started.itemId }', /unknown event/],
    ['automation A { on Started sequence by itemId }', /expected Event.field/],
    ['automation A { on Started sequence by Started.missing }', /top-level event field/],
    ['automation A { on Started sequence by North.Started.items.id }', /expected Event.field/],
    ['automation A { on Started on Finished sequence by Started.itemId }', /no key source for North.Finished/],
    ['automation A { on Started for each Started.items as item sequence by item.id }', /fan-out/],
    ['automation A { on Started sequence by Started.flag }', /UUID, Long or String/],
    ...['items', 'flags', 'optionalId'].map((field): [string, RegExp] =>
      [`automation A { on Started sequence by Started.${field} }`, /required scalar/]),
    ['readmodel A { subscribe Started sequence by other itemId: UUID id from Started.itemId }', /single id/],
    ['readmodel A { subscribe Started sequence by rowId rowId: UUID id }', /direct event field/],
    ['readmodel A { subscribe Started sequence by rowId rowId: Long id from Started.itemId }', /expected projection key type/],
    ['readmodel A { subscribe Started sequence by rowId rowId: UUID id from Started.itemId, Started.other }', /multiple key sources/],
    ['readmodel A { subscribe Started subscribe Finished sequence by rowId rowId: UUID id from Started.itemId }', /no key source/],
    ['readmodel A { subscribe Started sequence by rowId rowId: UUID id from Started.optionalId }', /required scalar/]
  ];
  for (const [body, pattern] of cases) {
    const m = parse(body);
    assert.match(m.diagnostics.join('\n'), pattern, body);
    const seq = sequenceOf(m, 'A');
    if (seq?.mode === 'KEYED') assert.deepEqual(seq.bindings, [], body);
  }
});

test('ambiguous key reference points at the consuming declaration in the right file', () => {
  const model = parseMedolSources([
    {sourceName: 'publishers.medol', text: publish('North') + publish('South')},
    {sourceName: 'reader.medol', text: consumer('automation A { on North.Started\nsequence by Started.itemId }')}
  ]);
  const issue = model.diagnosticDetails.find(d => d.message.includes('ambiguous event Started'));
  assert.equal(issue?.sourceName, 'reader.medol');
  assert.equal(issue?.range?.start.line, 2);
});

test('conflicting declarations point at the second clause and leave no active policy', () => {
  const model = parseMedolSources([
    {sourceName: 'publisher.medol', text: publish('North')},
    {sourceName: 'reader.medol', text: consumer('automation A { on Started sequence by Started.itemId\nsequence serial }')}
  ]);
  const issue = model.diagnosticDetails.find(d => d.message.includes('duplicate sequence'));
  assert.equal(issue?.sourceName, 'reader.medol');
  assert.equal(issue?.range?.start.line, 2);
  assert.equal(sequenceOf(model, 'A'), undefined);
});
