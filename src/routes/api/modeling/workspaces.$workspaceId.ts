import { createFileRoute } from '@tanstack/react-router';
import { project, ProjectConflict } from '../../../server/projectWorkspace';
import {
  readModelingWorkspace,
  removeModelingWorkspace,
  updateModelingWorkspace
} from '../../../server/modelingWorkspaceRepository';
import { validateWorkspaceInput } from '../../../server/modelingWorkspaceValidation';

export const Route = createFileRoute('/api/modeling/workspaces/$workspaceId')({
  server: {
    handlers: {
      GET: ({ params, request }) => {
        if (new URL(request.url).searchParams.get('view') === 'status') {
          if (!project || params.workspaceId !== 'project') return new Response(null, {status: 404});
          try {
            return Response.json(project.status(), {headers: {'Cache-Control': 'no-store'}});
          } catch {
            return Response.json({error: 'Cannot read project metadata'}, {status: 422});
          }
        }
        const workspace = readModelingWorkspace(params.workspaceId);
        return workspace
          ? Response.json({ workspace })
          : Response.json({ error: 'workspace not found' }, { status: 404 });
      },
      PUT: async ({ request, params }) => {
        const body = await request.json() as { name?: unknown; dsl?: unknown };
        const validation = validateWorkspaceInput(body, false);
        if (validation.error) {
          return Response.json({ error: validation.error }, { status: 400 });
        }
        if (validation.name === undefined && validation.dsl === undefined) {
          return Response.json({ error: 'name or dsl is required' }, { status: 400 });
        }

        let workspace;
        try {
          const revision = 'revision' in body && typeof body.revision === 'string' ? body.revision : undefined;
          workspace = updateModelingWorkspace(params.workspaceId, { ...validation, revision });
        } catch (error) {
          if (error instanceof ProjectConflict) return Response.json({ error: error.message }, { status: 409 });
          throw error;
        }
        return workspace
          ? Response.json({ workspace })
          : Response.json({ error: 'workspace not found' }, { status: 404 });
      },
      DELETE: ({ params }) => {
        return removeModelingWorkspace(params.workspaceId)
          ? new Response(null, { status: 204 })
          : Response.json({ error: 'workspace not found' }, { status: 404 });
      }
    }
  }
});
