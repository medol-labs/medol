import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { journeyReviewer } from '../../../server/journeyReviewer';
import { JourneyModelError, JourneyValidationError } from '../../../server/journeyModelValidation';
import {
  exportJourneyCases, journeyCatalogForVersion, listJourneyRecords, reviewJourney, saveCurrentJourneyModelVersion, saveJourneyDraft, saveJourneyParameterSet, saveJourneyPreparationCatalog
} from '../../../server/journeyAcceptanceRepository';
import { listModelingWorkspaceVersions, readModelingWorkspace } from '../../../server/modelingWorkspaceRepository';

const sharedReview = () => (process.env.MEDOL_JOURNEY_REVIEW_MODE ?? 'local') !== 'local';
const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), draft: z.unknown() }),
  z.strictObject({ action: z.literal('submit'), id: z.string(), revision: z.number().int().positive() }),
  z.strictObject({ action: z.literal('approve'), id: z.string(), revision: z.number().int().positive() }),
  z.strictObject({ action: z.literal('parameter-set'), set: z.unknown() }),
  z.strictObject({ action: z.literal('preparation-catalog'), catalog: z.unknown() }),
  z.strictObject({ action: z.literal('save-model-version') })
]);

function withWorkspace(request: Request, action: (workspaceId: string, params: URLSearchParams) => Response | Promise<Response>) {
  if (process.env.MEDOL_PROJECT_ROOT) return new Response(null, { status: 404 });
  const params = new URL(request.url).searchParams;
  const workspaceId = params.get('workspaceId');
  if (!workspaceId || !readModelingWorkspace(workspaceId)) {
    return Response.json({ error: 'Choose a modeling workspace.' }, { status: 404 });
  }
  return Promise.resolve().then(() => action(workspaceId, params)).catch((error: unknown) => {
    const message = error instanceof z.ZodError
      ? error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')
      : error instanceof Error ? error.message : 'Journey acceptance request failed.';
    return Response.json({ error: message, ...(error instanceof JourneyValidationError && { rowId: error.rowId }),
      ...(error instanceof JourneyModelError && { diagnostics: error.diagnostics }) }, { status: 400 });
  });
}

export const Route = createFileRoute('/api/modeling/journeys')({
  server: {
    handlers: {
      GET: ({ request }) => withWorkspace(request, (workspaceId, params) => {
        const versionId = params.get('versionId');
        if (params.has('export')) {
          const bundle = exportJourneyCases(workspaceId, versionId ?? '', params.getAll('case'), params.getAll('set'), sharedReview());
          return new Response(JSON.stringify(bundle, null, 2) + '\n', { headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="journey-cases.json"'
          } });
        }
        if (versionId) return Response.json(journeyCatalogForVersion(workspaceId, versionId));
        const workspace = readModelingWorkspace(workspaceId);
        return Response.json({
          ...listJourneyRecords(workspaceId),
          versions: listModelingWorkspaceVersions(workspaceId),
          workspaceName: workspace?.name,
          headVersionId: workspace?.headVersionId,
          reviewer: journeyReviewer(request, workspaceId) ?? null,
          requiresVerifiedReviews: sharedReview()
        }, { headers: { 'Cache-Control': 'no-store' } });
      }),
      POST: ({ request }) => withWorkspace(request, async workspaceId => {
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return Response.json({ error: 'Send this request as application/json.' }, { status: 415 });
        }
        const action = actionSchema.parse(await request.json());
        if (action.action === 'save-model-version') {
          const { dsl, ...version } = saveCurrentJourneyModelVersion(workspaceId);
          return Response.json(version);
        }
        if (action.action === 'save') return Response.json(saveJourneyDraft(workspaceId, action.draft));
        if (action.action === 'preparation-catalog') {
          if (sharedReview() && !journeyReviewer(request, workspaceId)) {
            return Response.json({ error: 'Your account does not have permission to register preparation flows.' }, { status: 403 });
          }
          return Response.json(saveJourneyPreparationCatalog(workspaceId, action.catalog));
        }
        if (action.action === 'parameter-set') return Response.json(saveJourneyParameterSet(workspaceId, action.set));
        const reviewer = action.action === 'approve' ? journeyReviewer(request, workspaceId) : undefined;
        if (action.action === 'approve' && !reviewer) {
          return Response.json({ error: 'Your account does not have review permission for this workspace.' }, { status: 403 });
        }
        return Response.json(reviewJourney(workspaceId, action.id, action.revision, reviewer, sharedReview() ? 'proxy' : 'local'));
      })
    }
  }
});
