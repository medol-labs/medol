import { project } from './projectWorkspace';
import { documentDatabase } from './documentDatabase';
import { readModelingWorkspaceVersion } from './modelingWorkspaceRepository';

// Compatibility only: workspace archive round trips and historical glossaries.
if (!project) {
  documentDatabase.exec(`
    CREATE TABLE IF NOT EXISTS modeling_documents (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL,
      language TEXT NOT NULL,
      markdown TEXT NOT NULL,
      generated_markdown TEXT,
      source_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS modeling_documents_workspace_updated_at
    ON modeling_documents(workspace_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS modeling_document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL,
      language TEXT NOT NULL,
      source_hash TEXT,
      workspace_version_id TEXT,
      workspace_version_no INTEGER,
      workspace_version_message TEXT,
      markdown TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS modeling_document_versions_document_created_at
    ON modeling_document_versions(document_id, created_at ASC);
  `);

  const documentColumns = documentDatabase
    .prepare('PRAGMA table_info(modeling_documents)')
    .all() as Array<{ name: string }>;
  if (!documentColumns.some((column) => column.name === 'source_hash')) {
    documentDatabase.exec('ALTER TABLE modeling_documents ADD COLUMN source_hash TEXT');
  }
  if (!documentColumns.some((column) => column.name === 'generated_markdown')) {
    documentDatabase.exec('ALTER TABLE modeling_documents ADD COLUMN generated_markdown TEXT');
  }
  if (!documentColumns.some((column) => column.name === 'source_association')) {
    documentDatabase.exec('ALTER TABLE modeling_documents ADD COLUMN source_association TEXT');
  }

  const versionColumns = documentDatabase.prepare('PRAGMA table_info(modeling_document_versions)')
    .all() as Array<{ name: string }>;
  documentDatabase.transaction(() => {
    if (!versionColumns.some((column) => column.name === 'revision_no')) {
      documentDatabase.exec(`
        ALTER TABLE modeling_document_versions ADD COLUMN revision_no INTEGER;
        WITH numbered AS (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY created_at, rowid) AS number
          FROM modeling_document_versions
        )
        UPDATE modeling_document_versions SET revision_no = (
          SELECT number FROM numbered WHERE numbered.id = modeling_document_versions.id
        );
      `);
    }
    if (!versionColumns.some((column) => column.name === 'origin')) {
      documentDatabase.exec("ALTER TABLE modeling_document_versions ADD COLUMN origin TEXT NOT NULL DEFAULT 'legacy'");
    }
    if (!versionColumns.some((column) => column.name === 'workspace_release_label')) {
      documentDatabase.exec('ALTER TABLE modeling_document_versions ADD COLUMN workspace_release_label TEXT');
      const rows = documentDatabase.prepare(`
        SELECT id, workspace_id, workspace_version_id FROM modeling_document_versions
        WHERE workspace_version_id IS NOT NULL
      `).all() as Array<{ id: string; workspace_id: string; workspace_version_id: string }>;
      const updateLabel = documentDatabase.prepare('UPDATE modeling_document_versions SET workspace_release_label = ? WHERE id = ?');
      for (const row of rows) {
        const label = readModelingWorkspaceVersion(row.workspace_id, row.workspace_version_id)?.release?.label;
        if (label) updateLabel.run(label, row.id);
      }
    }
    documentDatabase.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS modeling_document_versions_revision
      ON modeling_document_versions(document_id, revision_no);
    `);
  })();
}

export function legacyGlossaries(workspaceId: string) {
  if (project) return [];
  return documentDatabase.prepare(`
    SELECT language, source_hash AS sourceHash, updated_at AS updatedAt, markdown
    FROM modeling_documents WHERE workspace_id = ? AND kind = 'model-translations'
  `).all(workspaceId) as {language: string; sourceHash?: string; updatedAt: string; markdown: string}[];
}
