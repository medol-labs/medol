import { MedolValidationError } from './dslToConfig';
import { queryAccessMessage } from './queryAccess';
import { modelToCodegenModel } from './codegenModel';
import { parseMedolFile } from './medolProject';
import { analyzeFieldLineage } from './fieldLineage';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { relative, resolve, sep } from 'node:path';
import { hashMedolSource } from '../features/documentation/documentReferences';
import { buildModelTranslationCatalog, withCodegenTranslations } from '../features/model-i18n/modelTranslation';
import { withCodegenProvenance } from './codegenProvenance';

const input = process.argv[2];
const locale = readOption('--locale') ?? readOption('--language');
const workspaceId = readOption('--workspace-id');

if (!input) {
  console.error('Usage: npm run medol:to-codegen-model -- ./model.medol [--locale zh-CN] [--workspace-id default] [--release v1.0.0]');
  process.exitCode = 1;
} else {
  try {
    const project = readOption('--project-root');
    const dependencies: Record<string, string> = Object.create(null);
    let entryText: string | undefined;
    const parsed = parseMedolFile(input, undefined, sources => {
      for (const {sourceName, text} of sources) {
        if (sourceName === resolve(input)) entryText = text;
        if (!project || !sourceName) continue;
        const key = sourceName.startsWith('<builtin:') ? sourceName : relative(project, sourceName).split(sep).join('/');
        if (key.startsWith('../')) throw new Error('Imported source outside project: ' + key);
        dependencies[key] = createHash('sha256').update(text).digest('hex');
      }
    });
    if (parsed.diagnostics.length) throw new MedolValidationError(parsed.diagnostics);
    let model = modelToCodegenModel(parsed);
    for (const check of model.queryAccessChecks ?? []) {
      if (!check.granted) console.error(`[medol] Query access warning: ${queryAccessMessage(check)}`);
    }
    const reviewCount = analyzeFieldLineage(parsed).diagnostics.filter((item) => item.severity === 'warning').length;
    if (reviewCount) console.error(`[medol] ${reviewCount} field-source review warnings. Inspect Business Analysis > Generation Checks or run npm run medol:check -- ${input}.`);
    const sourceText = entryText ?? readFileSync(input, 'utf8');
    if (locale) {
      const { readResolvedModelTranslations } = await import('../server/modelTranslationResolver');
      const sourceHash = hashMedolSource(sourceText);
      const catalog = buildModelTranslationCatalog(model);
      const translations = readResolvedModelTranslations({
        workspaceId,
        sourceHash,
        locale
      }, catalog.sourceTexts).translations;
      model = withCodegenTranslations(model, locale, translations);
    }
    model = await withCodegenProvenance(model, sourceText, { workspaceId, releaseLabel: readOption('--release') });
    if (project) Object.assign(model.metadata!, { dependencies });
    console.log(JSON.stringify(model, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

function readOption(name: string): string | undefined {
  const inline = process.argv.find((argument) => argument.startsWith(`${name}=`));
  if (inline !== undefined) {
    const value = inline.slice(name.length + 1).trim();
    if (!value) throw new Error(`Missing value for ${name}`);
    return value;
  }
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
}
