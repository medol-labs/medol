import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type FieldChange = { name: string; status: string; before?: {type?: string}; after?: {type?: string}; changed: string[] };
type Item = { id: string; kind: string; name: string; context?: string; status?: string; properties?: string[]; path?: string[]; fields?: FieldChange[] };
type Report = {
  schemaVersion: number;
  afterExport: string;
  before: string;
  exporterChanged: boolean;
  changes: Item[];
  affected: Item[];
  review: { compatibility: string[] };
  unresolved: string[];
};
type Baseline = { version: number; target: string; inputs: Record<string, string>; files: Record<string, {kind: string}> };
type Export = { metadata?: {source?: {sha256?: string}; dependencies?: Record<string, string>} };
type Lock = {version: number; targets: string[]; tools?: {images?: Record<string, string>}};

export function readProjectStatus(root: string, reportFile?: string) {
  // Manifests are project-controlled. Never follow a path outside the project or through a symlink.
  const file = (name: string) => {
    let path = root;
    for (const part of name.split('/')) {
      if (!part || ['.', '..', '.git'].includes(part) || part.includes('\\')) throw Error('Invalid project path');
      path = join(path, part);
      const stat = lstatSync(path, {throwIfNoEntry: false});
      if (!stat) return;
      if (stat.isSymbolicLink()) throw Error('Invalid symlink');
    }
    if (!lstatSync(path).isFile()) throw Error('Invalid project file');
    return readFileSync(path);
  };
  const hashes = new Map<string, string | undefined>();
  const digest = (name: string, data?: Buffer) => {
    if (!hashes.has(name)) {
      const bytes = data ?? file(name);
      hashes.set(name, bytes && createHash('sha256').update(bytes).digest('hex'));
    }
    return hashes.get(name);
  };
  const json = <T>(name: string): T | undefined => {
    const data = file(name);
    if (!data) return;
    digest(name, data);
    return JSON.parse(data.toString());
  };
  const modelPath = '.medol/codegen-model.json';
  const sourcePath = '.medol/source.medol';
  const revision = digest(sourcePath);
  const model = json<Export>(modelPath);
  const inputs = model?.metadata?.dependencies;
  const current = Boolean(revision && inputs && inputs[sourcePath] === revision &&
    model?.metadata?.source?.sha256 === revision &&
    Object.entries(inputs).every(([name, hash]) => name.startsWith('<builtin:') || digest(name) === hash));
  const lock = json<Lock>('.medol/medol.lock');
  if (lock && lock.version !== 2) throw Error('Unsupported lock');
  const targets = (lock?.targets ?? []).map(target => {
    if (!/^[a-z][a-z0-9]*$/.test(target)) throw Error('Invalid target');
    const record = json<Baseline>('.medol/baselines/' + target + '.json');
    if (!record || record.target !== target || record.version !== 1) return {target, status: 'Missing baseline'};
    const files = Object.values(record.files);
    const matches = current && record.inputs[modelPath] === digest(modelPath) &&
      Object.entries(record.inputs).every(([name, hash]) => digest(name) === hash);
    return {target, status: matches ? 'Inputs match' : 'Inputs changed', count: files.length,
      kept: files.filter(entry => entry.kind === 'keep').length};
  });
  const reviewKind = lock ? 'upgrade' : 'adoption';
  const review = json<{conflicts: {decision?: string}[]}>('.medol/' + reviewKind + '/review.json');
  function impact() {
    if (!reportFile) return {status: 'Not loaded'} as const;
    try {
      const report: Report = JSON.parse(readFileSync(reportFile, 'utf8'));
      if (report.schemaVersion !== 1 || !report.afterExport || typeof report.before !== 'string') throw Error('Unsupported report');
      if (!current || report.afterExport !== digest(modelPath)) return {status: 'Stale'} as const;
      const rows = [...report.changes, ...report.affected].map(({id, name, kind, context, status, properties, path, fields}) => ({
        id, name, kind, context, status: status ?? 'downstream', properties, path,
        fields: fields?.map(field => ({
          name: field.name, status: field.status, from: field.before?.type, to: field.after?.type,
          changed: field.status === 'modified' ? field.changed.join(', ') : ''
        })),
        review: report.review.compatibility.includes(id)
      }));
      return {status: 'Current', before: report.before, exporterChanged: report.exporterChanged,
        direct: report.changes.length, downstream: report.affected.length, unresolved: report.unresolved.length, rows} as const;
    } catch {
      return {status: 'Unavailable'} as const;
    }
  }
  return {
    revision, exported: !model ? 'Missing' : current ? 'Current' : 'Stale',
    locked: Boolean(lock), generator: lock?.tools?.images?.generatorImage, targets,
    review: review && {kind: reviewKind, pending: review.conflicts.filter(c =>
      !['keep', 'replace', 'custom'].includes(c.decision ?? '')).length, total: review.conflicts.length},
    impact: impact()
  };
}

export type ProjectStatus = ReturnType<typeof readProjectStatus>;
