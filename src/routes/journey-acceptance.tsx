import { createFileRoute, Link } from '@tanstack/react-router';
import { JourneyAcceptanceWorkspace } from '../features/journey-acceptance/JourneyAcceptanceWorkspace';

export const Route = createFileRoute('/journey-acceptance')({
  validateSearch: (search: Record<string, unknown>) => ({
    workspaceId: typeof search.workspaceId === 'string' ? search.workspaceId : ''
  }),
  component: JourneyAcceptancePage
});

function JourneyAcceptancePage() {
  const { workspaceId } = Route.useSearch();
  return workspaceId ? <JourneyAcceptanceWorkspace key={workspaceId} workspaceId={workspaceId} />
    : <main className="journey-workspace"><h1>Journey Acceptance</h1><Link to="/">Choose a modeling workspace</Link></main>;
}
