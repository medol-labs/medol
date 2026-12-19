import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {readProjectStatus} from './projectStatus';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'project-status-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const write = (name: string, value: unknown) => {
    const data = typeof value === 'string' ? value : JSON.stringify(value);
    writeFileSync(join(root, '.medol', name), data);
    return createHash('sha256').update(data).digest('hex');
  };
  mkdirSync(join(root, '.medol/baselines'), {recursive: true});
  const source = write('source.medol', 'domain Sales {}');
  const part = write('part.medol', 'part');
  const dependencies = {'.medol/source.medol': source, '.medol/part.medol': part};
  const model = {metadata: {source: {sha256: source}, dependencies}};
  const setup = () => {
    const exported = write('codegen-model.json', model);
    write('medol.lock', {version: 2, targets: ['docs', 'refine']});
    write('baselines/docs.json', {version: 1, target: 'docs', inputs: {'.medol/codegen-model.json': exported},
      files: {a: {kind: 'keep'}, b: {kind: 'managed'}}});
    write('report.json', {schemaVersion: 1, afterExport: exported, before: source,
      changes: [{id: 'a', name: 'Save', kind: 'commands', status: 'modified', secret: 'hidden-value',
        fields: [{name: 'amount', status: 'modified', before: {type: 'Int'}, after: {type: 'Long'}, changed: ['type']}]}],
      affected: [], review: {compatibility: ['a']}, unresolved: []});
  };
  return {root, setup, model, write, read: () => readProjectStatus(root, join(root, '.medol/report.json'))};
}

test('export, impact and generation baselines track disk and import changes', t => {
  const {setup, read, root, write, model} = fixture(t);
  assert.equal(readProjectStatus(root).exported, 'Missing');
  assert.equal(readProjectStatus(root).impact.status, 'Not loaded');
  setup();
  const snapshot = read();
  assert.equal(snapshot.exported, 'Current');
  assert.equal(snapshot.impact.status, 'Current');
  assert.equal(snapshot.impact.rows[0].fields?.[0].to, 'Long');
  assert.ok(!JSON.stringify(snapshot).includes('hidden-value'));
  assert.deepEqual(snapshot.targets[0], {target: 'docs', status: 'Inputs match', count: 2, kept: 1});
  assert.equal(snapshot.targets[1].status, 'Missing baseline');
  write('codegen-model.json', {...model, newExporterField: true});
  assert.equal(read().impact.status, 'Stale');
  assert.equal(read().targets[0].status, 'Inputs changed');
  setup();
  write('part.medol', 'changed');
  assert.equal(read().exported, 'Stale');
  assert.equal(read().impact.status, 'Stale');
  assert.equal(read().targets[0].status, 'Inputs changed');
});

test('locked projects show upgrade review instead of historic adoption', t => {
  const {root, read, setup, write} = fixture(t);
  mkdirSync(join(root, '.medol/adoption'));
  write('adoption/review.json', {conflicts: [{decision: 'keep'}, {decision: null}]});
  assert.deepEqual(read().review, {kind: 'adoption', pending: 1, total: 2});
  setup();
  assert.equal(read().review, undefined);
  mkdirSync(join(root, '.medol/upgrade'));
  write('upgrade/review.json', {conflicts: [{decision: 'replace'}]});
  write('report.json', '{');
  assert.equal(read().impact.status, 'Unavailable');
  assert.deepEqual(read().review, {kind: 'upgrade', pending: 0, total: 1});
});

test('manifest paths cannot escape the project or traverse symlinks', t => {
  const {root, write, setup, read, model} = fixture(t);
  setup();
  const dependencies = model.metadata.dependencies;
  write('codegen-model.json', {metadata: {...model.metadata, dependencies: {...dependencies, '../outside': 'x'}}});
  assert.throws(read, /Invalid project path/);
  symlinkSync(tmpdir(), join(root, '.medol/link'));
  write('codegen-model.json', {metadata: {...model.metadata, dependencies: {...dependencies, '.medol/link/file': 'x'}}});
  assert.throws(read, /symlink/);
});
