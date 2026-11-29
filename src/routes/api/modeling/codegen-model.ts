import { createFileRoute } from '@tanstack/react-router';
import { hashMedolSource } from '../../../features/documentation/documentReferences';
import {
  buildModelTranslationCatalog,
  normalizeModelTranslations,
  withCodegenTranslations,
  type ModelTranslations
} from '../../../features/model-i18n/modelTranslation';
import { modelToCodegenModel, type CodegenModel } from '../../../lib/codegenModel';
import { parseMedol } from '../../../lib/dslParser';
import { withCodegenProvenance } from '../../../lib/codegenProvenance';
import { FieldSourceValidationError } from '../../../lib/fieldLineage';
import { listResolvedModelTranslationLocales, readResolvedModelTranslations } from '../../../server/modelTranslationResolver';
import {
  listModelingWorkspaces,
  readModelingWorkspace,
  readModelingWorkspaceVersion
} from '../../../server/modelingWorkspaceRepository';

export const Route = createFileRoute('/api/modeling/codegen-model')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const workspaceId = url.searchParams.get('workspaceId')?.trim();
        const versionId = url.searchParams.get('versionId')?.trim();
        const locale = url.searchParams.get('locale') ?? url.searchParams.get('language');
        const separateTranslations = url.searchParams.get('translationBundle') === 'true';
        if (versionId && !workspaceId) {
          return Response.json({
            error: 'workspaceId is required when versionId is provided'
          }, { status: 400 });
        }

        const workspace = workspaceId
          ? readModelingWorkspace(workspaceId)
          : readLatestWorkspace();

        if (!workspace) {
          return Response.json({
            error: workspaceId ? 'workspace not found' : 'no workspaces found'
          }, { status: 404 });
        }

        const selectedVersionId = versionId ?? workspace.headVersionId;
        const selectedVersion = selectedVersionId
          ? readModelingWorkspaceVersion(workspace.id, selectedVersionId)
          : undefined;
        const version = (versionId || selectedVersion?.dsl === workspace.dsl) ? selectedVersion : undefined;
        if (versionId && !version) {
          return Response.json({ error: 'workspace version not found' }, { status: 404 });
        }

        const dsl = version?.dsl ?? workspace.dsl;
        const model = parseMedol(dsl);
        if (model.diagnostics.length > 0) {
          return Response.json({
            error: 'MEDOL validation failed',
            diagnostics: model.diagnostics
          }, { status: 400 });
        }

        const sourceHash = hashMedolSource(dsl);
        let codegenModel: CodegenModel;
        try {
          codegenModel = modelToCodegenModel(model);
        } catch (error) {
          if (!(error instanceof FieldSourceValidationError)) throw error;
          return Response.json({
            error: 'MEDOL field-source validation failed',
            diagnostics: error.diagnostics.map((item) => item.message),
            diagnosticDetails: error.diagnostics
          }, { status: 400 });
        }
        if (locale && !separateTranslations) {
          const translations = readCurrentCodegenTranslations({
            codegenModel,
            workspaceId: workspace.id,
            sourceHash,
            locale
          });
          codegenModel = withCodegenTranslations(codegenModel, locale, translations);
        }

        codegenModel = await withCodegenProvenance(codegenModel, dsl, { workspaceId: workspace.id, version });
        const exportPayload = separateTranslations ? {
          model: codegenModel,
          translationBundle: {
            sourceHash: codegenModel.metadata!.source.sha256,
            ...readCodegenTranslationBundle({ codegenModel, workspaceId: workspace.id, sourceHash, locale })
          }
        } : codegenModel;
        return new Response(JSON.stringify(exportPayload, null, 2), {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': contentDisposition(codegenModelFilename(locale)),
            'X-Medol-Workspace-Id': workspace.id,
            'X-Medol-Workspace-Name': encodeURIComponent(workspace.name),
            ...(version ? {
              'X-Medol-Version-Id': version.id,
              'X-Medol-Version-No': String(version.versionNo),
              'X-Medol-Model-Hash': version.modelHash
            } : {}),
            'X-Medol-Source-Hash': sourceHash,
            ...(locale ? { 'X-Medol-Locale': locale } : {})
          }
        });
      }
    }
  }
});

const readCodegenTranslationBundle = (input: {
  codegenModel: CodegenModel;
  workspaceId: string;
  sourceHash: string;
  locale: string | null;
}) => {
  const { sourceTexts } = buildModelTranslationCatalog(input.codegenModel);
  const requested = input.locale ? [input.locale] : listResolvedModelTranslationLocales(input.workspaceId);
  const translations: Record<string, ModelTranslations> = {};
  for (const locale of requested) {
    const resolved = readResolvedModelTranslations({ ...input, locale }, sourceTexts, { persistResolved: false });
    const localized = normalizeModelTranslations(locale, resolved.translations);
    if (Object.keys(localized).length > 0) translations[locale] = localized;
  }
  return { locales: Object.keys(translations), translations };
};

const readLatestWorkspace = () => {
  const latest = listModelingWorkspaces()[0];
  return latest ? readModelingWorkspace(latest.id) : undefined;
};

const readCurrentCodegenTranslations = (input: {
  codegenModel: CodegenModel;
  workspaceId?: string;
  sourceHash: string;
  locale: string;
}): ModelTranslations => {
  const catalog = buildModelTranslationCatalog(input.codegenModel);
  return readResolvedModelTranslations(input, catalog.sourceTexts).translations;
};

const contentDisposition = (filename: string): string => {
  const fallback = filename.replace(/[^\w.-]+/g, '-');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
};

const codegenModelFilename = (locale: string | null): string =>
  locale ? `codegen-model.${locale}.json` : 'codegen-model.json';
