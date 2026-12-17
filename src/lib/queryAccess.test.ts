import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMedol } from './dslParser';
import { modelToCodegenModel } from './codegenModel';
import { codegenModelToConfig } from './codegenToConfig';
import { configToDsl } from './configToDsl';

const source = (grants: string, marker = '[]') => `
  context Directory {
    slice Entries {
      actor Manager
      readmodel Entries${marker} {
        entryId: UUID id
        ${grants}
      }
    }
  }
  context Requests {
    slice Pick {
      actor Operator
      command Pick { entryId: UUID from Entries.entryId }
    }
  }`;

test('explicit grants are owned by a view and checked against the consuming actor', () => {
  const model = parseMedol(source('allow Manager read list allow Operator list'));
  assert.deepEqual(model.diagnostics, []);
  const result = modelToCodegenModel(model);
  assert.deepEqual(result.slices[0].readmodels[0].queryGrants, [
    { actor: 'Manager', actions: ['read', 'list'] }, { actor: 'Operator', actions: ['list'] }
  ]);
  assert.deepEqual(result.queryAccessChecks, [{
    context: 'Requests', command: 'Pick', actor: 'Operator', sourceContext: 'Directory',
    readModel: 'Entries', mode: 'explicit', action: 'list', granted: true
  }]);
  const detail = modelToCodegenModel(parseMedol(source('allow Operator read', '')));
  assert.equal(detail.queryAccessChecks?.[0].action, 'read');
});

test('implicit cross-context access is reported without widening grants', () => {
  const result = modelToCodegenModel(parseMedol(source('')));
  assert.equal(result.slices[0].readmodels[0].queryGrants, undefined);
  assert.equal(result.queryAccessChecks?.[0].mode, 'context');
  assert.equal(result.queryAccessChecks?.[0].granted, false);
});

test('explicit grants fail closed on missing, unknown, duplicate and colliding subjects', () => {
  for (const [grant, diagnostic] of [
    ['allow Manager read list', /Operator lacks list/],
    ['allow Operator read', /Operator lacks list/],
    ['allow Someone list', /unknown actor Someone/],
    ['allow Operator list list', /distinct/],
    ['allow Operator read allow Operator list', /duplicate allow/],
    ['allow Operator execute', /Expecting/]
  ] as const) assert.match(parseMedol(source(grant)).diagnostics.join('\n'), diagnostic);
  const invalid = parseMedol(source('allow Operator read'));
  assert.throws(() => modelToCodegenModel(invalid), /Operator lacks list/);
  assert.match(parseMedol(source('allow Operator list').replace('actor Manager','actor OPERATOR')).diagnostics.join('\n'), /collides/);
  assert.match(parseMedol(source('allow Operator list') + ' context More { slice Extra { readmodel ENTRIES[] { id: UUID } } }').diagnostics.join('\n'), /collides/);
});

test('explicit authorization applies to all local command actors and survives config conversion', () => {
  const text = `context Directory { slice Pick {
    actor Operator actor Manager
    command Pick { entryId: UUID from Entries.entryId }
    readmodel Entries[] { entryId: UUID id allow Operator list allow Manager list read }
  } }`;
  const parsed = parseMedol(text);
  assert.deepEqual(parsed.diagnostics, []);
  assert.match(parseMedol(text.replace('allow Manager list read', '')).diagnostics.join('\n'), /Manager lacks list/);
  const model = modelToCodegenModel(parsed);
  const roundTrip = parseMedol(configToDsl(codegenModelToConfig(model)));
  assert.deepEqual(roundTrip.diagnostics, []);
  assert.deepEqual(modelToCodegenModel(roundTrip).slices[0].readmodels[0].queryGrants, model.slices[0].readmodels[0].queryGrants);
});

test('named list and detail screens request independent permissions', () => {
  const screen = source('allow Operator list').replace('command Pick { entryId: UUID from Entries.entryId }', 'ui Entries list');
  const parsed = parseMedol(screen);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(modelToCodegenModel(parsed).queryAccessChecks?.[0].screen, 'Entries');
  assert.match(parseMedol(screen.replace('ui Entries list', 'ui Entries detail')).diagnostics.join('\n'), /Operator lacks read/);
});
