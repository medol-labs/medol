import { readFileSync } from 'node:fs';
import { modelToCodegenModel, validateCodegenSequencing, type CodegenModel } from './codegenModel';
import { parseMedolFile } from './medolProject';

function readModel(path: string): CodegenModel {
  if (path.endsWith('.json')) return JSON.parse(readFileSync(path, 'utf8'));
  const parsed = parseMedolFile(path);
  if (parsed.diagnostics.length) throw new Error(parsed.diagnostics.join('\n'));
  return modelToCodegenModel(parsed);
}

try {
  const path = process.argv[2];
  if (!path || path.startsWith('-')) throw new Error('Usage: medol:check-sequencing <source.medol|codegen-model.json> [--strict]');
  const model = readModel(path);
  const review = validateCodegenSequencing(model);
  const resolved = [
    ...model.slices.flatMap(s => [...s.readmodels, ...s.processors]),
    ...model.contexts.flatMap(c => c.standaloneElements ?? [])
  ].filter(e => e.sequencing).map(({id, modelContext: context, name, sequencing}) => ({id, context, name, sequencing}));
  console.log(JSON.stringify({resolved, review}, null, 2));
  if (process.argv.includes('--strict') && review.length) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
