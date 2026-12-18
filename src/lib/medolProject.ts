import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, normalize, resolve } from 'node:path';
import { parseMedolSources, readMedolImports, type MedolImportReference, type MedolSource } from './dslParser';
import {
  resolveBuiltinDeploymentOnlyImport,
  resolveBuiltinMedolImport,
  supportedBuiltinMedolImports
} from './builtinMedolModels';
import type { EmModel } from './model';

export interface MedolProjectFileSystem {
  readFile(path: string): string;
  resolveImport(importer: string, imported: string): string;
}

const nodeFileSystem: MedolProjectFileSystem = {
  readFile: (path) => readFileSync(path, 'utf8'),
  resolveImport: (importer, imported) =>
    normalize(isAbsolute(imported) ? imported : resolve(dirname(importer), imported))
};

export const parseMedolFile = (
  entryPath: string,
  fileSystem: MedolProjectFileSystem = nodeFileSystem,
  onSources?: (sources: readonly MedolSource[]) => void
): EmModel => {
  const entry = normalize(resolve(entryPath));
  const sources: MedolSource[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const builtinVisited = new Set<string>();
  const diagnostics: string[] = [];

  const visit = (path: string, chain: string[]): void => {
    if (visited.has(path)) return;
    if (visiting.has(path)) {
      diagnostics.push(`Circular import: ${[...chain, path].join(' -> ')}.`);
      return;
    }

    visiting.add(path);
    let text: string;
    try {
      text = fileSystem.readFile(path);
    } catch (error) {
      diagnostics.push(`Unable to import ${path}: ${error instanceof Error ? error.message : String(error)}.`);
      visiting.delete(path);
      return;
    }

    for (const imported of readMedolImports(text)) {
      if (imported.path) {
        visit(fileSystem.resolveImport(path, imported.path), [...chain, path]);
      } else if (imported.module) {
        visitBuiltin(imported, { sources, diagnostics, builtinVisited });
      }
    }
    visiting.delete(path);
    visited.add(path);
    sources.push({ sourceName: path, text });
  };

  visit(entry, []);
  onSources?.(sources);
  const model = parseMedolSources(sources);
  model.diagnostics.unshift(...diagnostics);
  model.diagnosticDetails.unshift(...diagnostics.map((message) => ({ message })));
  return model;
};

const visitBuiltin = (
  imported: MedolImportReference,
  state: { sources: MedolSource[]; diagnostics: string[]; builtinVisited: Set<string> }
): void => {
  const moduleName = imported.module ?? '';
  const source = resolveBuiltinMedolImport(imported);
  if (!source) {
    state.diagnostics.push(`Unknown built-in import ${moduleName}. Supported built-ins: ${supportedBuiltinMedolImports().join(', ')}.`);
    return;
  }

  const sourceKey = moduleName;
  const deploymentKey = `${sourceKey}:${imported.deployment ?? ''}`;
  if (!state.builtinVisited.has(sourceKey)) {
    state.builtinVisited.add(sourceKey);
    state.builtinVisited.add(deploymentKey);
    state.sources.push(source);
    return;
  }

  if (state.builtinVisited.has(deploymentKey)) return;
  state.builtinVisited.add(deploymentKey);
  const deploymentSource = resolveBuiltinDeploymentOnlyImport(imported);
  if (deploymentSource) {
    state.sources.push(deploymentSource);
  }
};
