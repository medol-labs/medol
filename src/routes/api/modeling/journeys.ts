import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import {
  exportJourneyCases, journeyCatalogForVersion, listJourneyRecords, reviewJourney, saveJourneyDraft, saveJourneyParameterSet
} from '../../../server/journeyAcceptanceRepository';
import { listModelingWorkspaceVersions, readModelingWorkspace } from '../../../server/modelingWorkspaceRepository';

const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), draft: z.unknown() }),
  z.strictObject({ action: z.literal('submit'), id: z.string(), revision: z.number().int().positive() }),
  z.strictObject({ action: z.literal('approve'), id: z.string(), revision: z.number().int().positive(), reviewer: z.string() }),
  z.strictObject({ action: z.literal('parameter-set'), set: z.unknown() })
]);

function withWorkspace(request: Request, action: (workspaceId: string, params: URLSearchParams) => Response | Promise<Response>) {
  const params = new URL(request.url).searchParams;
  const workspaceId = params.get('workspaceId');
  if (!workspaceId || !readModelingWorkspace(workspaceId)) {
    return Response.json({ error: 'Choose a modeling workspace.' }, { status: 404 });
  }
  return Promise.resolve().then(() => action(workspaceId, params)).catch((error: unknown) => {
    const message = error instanceof z.ZodError
      ? error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')
      : error instanceof Error ? error.message : 'Journey acceptance request failed.';
    return Response.json({ error: message }, { status: 400 });
  });
}

export const Route = createFileRoute('/api/modeling/journeys')({
  server: {
    handlers: {
      GET: ({ request }) => withWorkspace(request, (workspaceId, params) => {
        const versionId = params.get('versionId');
        if (params.has('export')) {
          const bundle = exportJourneyCases(workspaceId, versionId ?? '', params.getAll('case'), params.getAll('set'));
          return new Response(JSON.stringify(bundle, null, 2) + '\n', { headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="journey-cases.json"'
          } });
        }
        if (versionId) return Response.json(journeyCatalogForVersion(workspaceId, versionId));
        return Response.json({
          ...listJourneyRecords(workspaceId),
          versions: listModelingWorkspaceVersions(workspaceId),
          workspaceName: readModelingWorkspace(workspaceId)?.name
        });
      }),
      POST: ({ request }) => withWorkspace(request, async workspaceId => {
        const action = actionSchema.parse(await request.json());
        if (action.action === 'save') return Response.json(saveJourneyDraft(workspaceId, action.draft));
        if (action.action === 'parameter-set') return Response.json(saveJourneyParameterSet(workspaceId, action.set));
        return Response.json(reviewJourney(workspaceId, action.id, action.revision,
          action.action === 'approve' ? action.reviewer : undefined));
      })
    }
  }
});
