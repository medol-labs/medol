import { ClipboardCheck, GitCompare, RefreshCw, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import { modelingWorkspaceClient } from '../features/workspace/httpModelingWorkspaceClient';
import { formatPersistenceStatus } from './studioTypes';
import { WorkspaceSwitcher } from '../features/workspace/WorkspaceSwitcher';
import { WorkspaceTransfer } from '../features/workspace/WorkspaceTransfer';
import { WorkspaceVersionPanel } from '../features/workspace/WorkspaceVersionPanel';
import type {
  CreateModelingWorkspaceVersionInput,
  ModelingWorkspaceVersion,
  ModelingWorkspaceVersionSummary,
  ModelingWorkspaceSummary
} from '../contracts/modelingWorkspace';
import type { ModelingWorkspace } from '../contracts/modelingWorkspace';
import type {
  WorkspacePersistenceStatus,
  WorkspaceVersionStatus
} from '../features/workspace/useModelingWorkspace';

export interface WorkspaceHeaderProps {
  projectMode?: boolean;
  reloadProject?: () => Promise<void>;
  getDsl: () => string;
  onImported: (workspace: ModelingWorkspace) => Promise<void>;
  workspaces: ModelingWorkspaceSummary[];
  activeWorkspaceId?: string;
  showJourneyLink?: boolean;
  activeWorkspace?: ModelingWorkspaceSummary;
  versions: ModelingWorkspaceVersionSummary[];
  persistenceStatus: WorkspacePersistenceStatus;
  versionStatus: WorkspaceVersionStatus;
  onSelect: (workspaceId: string) => void;
  onCreate: (name: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onCreateVersion: (input: CreateModelingWorkspaceVersionInput) => Promise<ModelingWorkspaceVersionSummary | undefined>;
  onLoadVersion: (versionId: string) => Promise<ModelingWorkspaceVersion | undefined>;
  onRestoreVersion: (versionId: string) => Promise<void>;
}

export function WorkspaceHeader({
  projectMode,
  reloadProject,
  workspaces,
  activeWorkspaceId,
  showJourneyLink = true,
  activeWorkspace,
  versions,
  persistenceStatus,
  versionStatus,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onCreateVersion,
  onLoadVersion,
  onRestoreVersion,
  getDsl,
  onImported
}: WorkspaceHeaderProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [disk, setDisk] = useState('');
  if (projectMode) {
    const busy = persistenceStatus === 'loading' || persistenceStatus === 'saving';
    const compare = async () => {
      try {
        setDisk((await modelingWorkspaceClient.get('project')).dsl);
        dialog.current?.showModal();
      } catch {
        window.alert('Cannot read .medol/source.medol');
      }
    };
    const reload = () => {
      if (persistenceStatus !== 'saved' && !window.confirm('Discard unsaved edits and reload from disk?')) return;
      dialog.current?.close();
      void reloadProject?.();
    };
    return (
      <div className="workspace-header">
        <span title={activeWorkspace?.name}>source.medol</span>
        <span role="status">{formatPersistenceStatus(persistenceStatus)}</span>
        <button type="button" title="Compare with disk" disabled={busy} onClick={compare}><GitCompare size={16} /></button>
        <button type="button" title="Reload from disk" disabled={busy} onClick={reload}><RefreshCw size={16} /></button>
        <dialog ref={dialog} className="m-auto w-[90vw] p-4" aria-label="Compare with disk">
          <div className="flex justify-between">
            <span>Disk (left) / Editor (right)</span>
            <button type="button" title="Close" onClick={() => dialog.current?.close()}><X size={16} /></button>
          </div>
          <DiffEditor height="70vh" original={disk} modified={getDsl()} options={{readOnly: true, automaticLayout: true}} />
        </dialog>
      </div>
    );
  }
  return (
    <div className="workspace-header">
      <WorkspaceSwitcher
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        status={persistenceStatus}
        onSelect={onSelect}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={onDelete}
        actions={(
          <>
            <WorkspaceVersionPanel
              activeWorkspaceId={activeWorkspaceId}
              activeHeadVersionId={activeWorkspace?.headVersionId}
              versions={versions}
              status={versionStatus}
              onCreateVersion={onCreateVersion}
              onLoadVersion={onLoadVersion}
              onRestoreVersion={onRestoreVersion}
            />
            <WorkspaceTransfer
              workspaceId={activeWorkspaceId}
              disabled={persistenceStatus === 'loading'}
              getDsl={getDsl}
              onImported={onImported}
            />
            {showJourneyLink && <JourneyAcceptanceLink workspaceId={activeWorkspaceId} />}
          </>
        )}
      />
    </div>
  );
}

export function JourneyAcceptanceLink({ workspaceId }: { workspaceId?: string }) {
  if (!workspaceId) return null;
  return (
    <a className="workspace-journey-link" aria-label="Journey Acceptance" title="Journey Acceptance"
      href={`/journey-acceptance?${new URLSearchParams({ workspaceId })}`}>
      <ClipboardCheck size={15} aria-hidden="true" />
      <span aria-hidden="true">Journeys</span>
    </a>
  );
}
