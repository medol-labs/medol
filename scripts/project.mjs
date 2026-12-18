import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [action, root = process.env.MEDOL_PROJECT_ROOT, dbPath, id] = process.argv.slice(2);
if (!root) throw new Error('Specify a project directory');
const dir = resolve(root, '.medol');
const source = resolve(dir, 'source.medol');
const app = fileURLToPath(new URL('../', import.meta.url));
if (action === 'migrate') {
  if (!dbPath || !id) throw new Error('migrate <project> <sqlite> <workspace-id>');
  const { default: Database } = await import('better-sqlite3');
  const db = new Database(dbPath, { readonly: true });
  const workspace = db.prepare('SELECT dsl FROM modeling_workspaces WHERE id = ?').get(id);
  db.close();
  if (!workspace) throw new Error('Unknown workspace');
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw new Error('Invalid project directory');
  writeFileSync(source, workspace.dsl, { flag: 'wx' });
} else if (['export', 'validate', 'i18n'].includes(action)) {
  if (!lstatSync(dir).isDirectory() || !lstatSync(source).isFile()) throw new Error('Invalid project source');
  const json = execFileSync(process.execPath, ['--import', 'tsx', 'src/lib/dslToCodegenModelCli.ts', source, '--project-root', resolve(root)], {
    cwd: app, maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit']
  });
  const file = resolve(dir, 'codegen-model.json');
  const tmp = file + '.' + randomUUID();
  try {
    const model = JSON.parse(json);
    const digest = createHash('sha256');
    const sources = readdirSync(resolve(app, 'src'), { recursive: true, encoding: 'utf8' })
      .filter(name => /^(lib|builtin-models|features\/model-i18n)\/.*\.(ts|medol)$/.test(name) && !name.endsWith('.test.ts')).sort();
    for (const file of ['package-lock.json', 'scripts/project.mjs', ...sources.map(name => 'src/' + name)]) {
      digest.update(file).update('\0').update(readFileSync(resolve(app, file))).update('\0');
    }
    model.metadata.exporterSha256 = digest.digest('hex');
    if (action === 'validate') {
      console.log('Validated', source, model.metadata.source.sha256);
      process.exit(0);
    }
    writeFileSync(tmp, JSON.stringify(model, null, 2) + '\n', { flag: 'wx' });
    for (const [name, hash] of Object.entries(model.metadata.dependencies)) {
      if (!name.startsWith('<builtin:') && hash !== createHash('sha256').update(readFileSync(resolve(root, name))).digest('hex')) {
        throw new Error('Source changed during export: ' + name);
      }
    }
    const { tsImport } = await import('tsx/esm/api');
    const { projectTranslations } = await tsImport('../src/features/model-i18n/projectTranslations.ts', import.meta.url);
    projectTranslations(root).sync(model, action === 'i18n' ? dbPath || 'zh-CN' : undefined);
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
} else if (action === 'open') {
  readFileSync(source);
  process.env.MEDOL_PROJECT_ROOT = resolve(root);
  const { createServer } = await import('vite');
  const server = await createServer({ root: app, server: { host: process.env.MEDOL_HOST || '127.0.0.1', strictPort: true } });
  await server.listen();
  server.printUrls();
} else throw new Error('Expected open, migrate, validate, i18n or export');
