import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { ModelingWorkspace, UpdateModelingWorkspaceInput } from '../contracts/modelingWorkspace';
import { readProjectStatus } from './projectStatus';

export class ProjectConflict extends Error {}

export function projectWorkspace(directory: string) {
  const root = resolve(directory);
  const dir = resolve(root, '.medol');
  const file = resolve(dir, 'source.medol');
  const read = (): ModelingWorkspace => {
    if (!lstatSync(dir).isDirectory() || !lstatSync(file).isFile()) {
      throw new Error('Expected a regular .medol/source.medol');
    }
    const dsl = readFileSync(file, 'utf8');
    const stat = lstatSync(file);
    return {
      id: 'project', name: basename(root), dsl,
      revision: createHash('sha256').update(dsl).digest('hex'),
      createdAt: stat.birthtime.toISOString(), updatedAt: stat.mtime.toISOString()
    };
  };
  const save = (input: UpdateModelingWorkspaceInput) => {
    const check = () => {
      const current = read();
      if (input.name !== undefined || input.revision !== current.revision) {
        throw new ProjectConflict('Project changed on disk. Preserve your edits and reload before saving.');
      }
      return current;
    };
    const current = check();
    if (input.dsl === undefined || current.dsl === input.dsl) return current;
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(tmp, input.dsl, { flag: 'wx', mode: lstatSync(file).mode });
      check();
      renameSync(tmp, file);
      return read();
    } finally {
      rmSync(tmp, { force: true });
    }
  };
  return { read, save, status: () => readProjectStatus(root, process.env.MEDOL_PROJECT_IMPACT) };
}

export const project = process.env.MEDOL_PROJECT_ROOT
  ? projectWorkspace(process.env.MEDOL_PROJECT_ROOT) : undefined;
