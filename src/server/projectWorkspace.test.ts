import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { projectWorkspace, ProjectConflict } from './projectWorkspace';

test('project export fingerprints transitive files and builtins without absolute paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'medol-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const model = join(dir, '.medol');
  mkdirSync(model);
  writeFileSync(join(model, 'source.medol'), 'import "./part.medol"\nimport dictionary-maintenance\n');
  writeFileSync(join(model, 'part.medol'), 'import "./orders.medol"');
  writeFileSync(join(model, 'orders.medol'), 'context Orders { concept Order {} }');
  const exportProject = () => execFileSync(process.execPath, ['scripts/project.mjs', 'export', dir], {stdio: 'pipe'});
  exportProject();
  const output = join(model, 'codegen-model.json');
  const text = readFileSync(output, 'utf8');
  const {dependencies} = JSON.parse(text).metadata;
  for (const name of ['.medol/source.medol', '.medol/part.medol', '.medol/orders.medol', '<builtin:dictionary-maintenance>']) {
    assert.match(dependencies[name], /^[a-f0-9]{64}$/);
  }
  rmSync(join(model, 'orders.medol'));
  assert.throws(exportProject);
  assert.equal(readFileSync(output, 'utf8'), text);
});

test('SQLite migration copies one draft and never overwrites the project', t => {
  const dir = mkdtempSync(join(tmpdir(), 'medol-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'backup.sqlite');
  const db = new Database(file);
  db.exec("CREATE TABLE modeling_workspaces(id TEXT, dsl TEXT); INSERT INTO modeling_workspaces VALUES ('w','draft')");
  db.close();
  const migrate = () => execFileSync(process.execPath, ['scripts/project.mjs', 'migrate', dir, file, 'w'], { stdio: 'pipe' });
  migrate();
  const workspace = projectWorkspace(dir);
  assert.equal(workspace.read().dsl, 'draft');
  workspace.save({revision: workspace.read().revision, dsl: 'changed'});
  assert.throws(migrate, /EEXIST/);
  assert.equal(workspace.read().dsl, 'changed');
});

test('project saves require a matching revision and preserve external changes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'medol-'));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, '.medol'));
  const file = join(dir, '.medol/source.medol');
  writeFileSync(file, 'original');
  const project = projectWorkspace(dir);
  const { revision } = project.read();
  const saved = project.save({ revision, dsl: 'new' });
  assert.notEqual(saved.revision, revision);
  assert.throws(() => project.save({ revision, dsl: 'stale' }), ProjectConflict);
  writeFileSync(file, 'external');
  assert.throws(() => project.save({ revision: saved.revision, dsl: 'late' }), ProjectConflict);
  assert.throws(() => project.save({ dsl: 'blind' }), ProjectConflict);
  assert.equal(readFileSync(file, 'utf8'), 'external');
});

test('project repository isolates both SQLite stores and blocks legacy mutations', t => {
  const dir = mkdtempSync(join(tmpdir(), 'medol-isolated-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.medol'));
  writeFileSync(join(dir, '.medol/source.medol'), 'original');
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {database} from './src/server/database.ts';
    import {documentDatabase} from './src/server/documentDatabase.ts';
    import * as repository from './src/server/modelingWorkspaceRepository.ts';
    assert.ok(database.memory && documentDatabase.memory);
    assert.equal(repository.listModelingWorkspaces().length, 1);
    assert.equal(repository.readModelingWorkspace('project').dsl, 'original');
    assert.equal(repository.removeModelingWorkspace('project'), false);
    assert.throws(() => repository.createModelingWorkspace({name: 'Other'}));
    assert.throws(() => repository.createModelingWorkspaceVersion('project', {}));
  `], {env: {...process.env, MEDOL_PROJECT_ROOT: dir}});
});
