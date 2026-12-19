import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  caseKey, setKey, journeyBodySchema, journeyDraftSchema, journeyId, journeyParameterSetInput, matchesJourneyScalar, preparationCatalogSchema,
  type ApprovedJourney, type JourneyDraft, type JourneyHistory, type JourneyModel,
  type JourneyParameterSet, type SavedJourneyDraft
} from './legacyJourneySchema';
import { database } from './database';

import { project } from './projectWorkspace';

if (!project) database.exec(`
  CREATE TABLE IF NOT EXISTS journey_preparation_catalogs (
    workspace_id TEXT PRIMARY KEY REFERENCES modeling_workspaces(id) ON DELETE CASCADE,
    payload TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS journey_drafts (
    workspace_id TEXT NOT NULL REFERENCES modeling_workspaces(id) ON DELETE CASCADE,
    case_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (workspace_id, case_id)
  );
  CREATE TABLE IF NOT EXISTS journey_approvals (
    workspace_id TEXT NOT NULL REFERENCES modeling_workspaces(id) ON DELETE CASCADE,
    case_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (workspace_id, case_id, version)
  );
  CREATE TABLE IF NOT EXISTS journey_parameter_sets (
    workspace_id TEXT NOT NULL REFERENCES modeling_workspaces(id) ON DELETE CASCADE,
    case_id TEXT NOT NULL,
    case_version INTEGER NOT NULL,
    set_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (workspace_id, case_id, case_version, set_id, version)
  );
`);

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => JSON.stringify(key) + ':' + canonicalJson(item)).join(',') + '}';
}

export function journeyFingerprint(model: JourneyModel, item: Omit<ApprovedJourney, 'approval'>) {
  return createHash('sha256').update(canonicalJson({ model, case: item })).digest('hex');
}

const positive = z.number().int().positive();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const journeyArchiveSchema = z.strictObject({
  preparationCatalog: preparationCatalogSchema.optional(),
  drafts: z.array(journeyDraftSchema.extend({ revision: positive, submitted: z.boolean() })),
  history: z.array(z.strictObject({
    preparation: preparationCatalogSchema, reviewSource: z.enum(['local', 'proxy', 'archive']).optional(),
    model: z.strictObject({ workspaceId: z.string().min(1), versionId: z.string().min(1), sourceSha256: hash }),
    item: journeyBodySchema.extend({ id: journeyId, version: positive, approval: z.strictObject({
      reviewer: z.string().trim().min(1), reviewedAt: z.iso.datetime(), fingerprint: hash
    }) })
  })),
  parameterSets: z.array(journeyParameterSetInput.extend({ version: positive }))
});

export function validateJourneyArchive(
  records: z.infer<typeof journeyArchiveSchema>, workspaceId: string, sources: Map<string, string>
) {
  const drafts = new Set<string>();
  for (const draft of records.drafts) {
    if (drafts.has(draft.id) || !sources.has(draft.versionId)) throw new Error('Invalid journey draft reference.');
    drafts.add(draft.id);
  }
  const cases = new Map<string, ApprovedJourney>();
  for (const { model, item: { approval, ...item } } of records.history) {
    const key = caseKey(item);
    const dsl = sources.get(model.versionId);
    if (cases.has(key) || !drafts.has(item.id) || dsl === undefined || model.workspaceId !== workspaceId
      || model.sourceSha256 !== createHash('sha256').update(dsl).digest('hex')
      || approval.fingerprint !== journeyFingerprint(model, item)) {
      throw new Error('Invalid journey approval reference or fingerprint.');
    }
    cases.set(key, { ...item, approval });
  }
  const sets = new Set<string>();
  for (const set of records.parameterSets) {
    const key = setKey(set);
    const item = cases.get(`${set.caseId}@${set.caseVersion}`);
    if (sets.has(key) || !item) throw new Error('Invalid journey parameter set reference.');
    validateParameterValues(item, set.values);
    sets.add(key);
  }
}

export function restoreJourneyArchive(
  records: z.infer<typeof journeyArchiveSchema>, workspaceId: string, versionIds: Map<string, string>
) {
  if (records.preparationCatalog) saveJourneyPreparationCatalog(workspaceId, records.preparationCatalog);
  for (const draft of records.drafts) {
    persistDraft(workspaceId, { ...draft, versionId: versionIds.get(draft.versionId)! });
  }
  for (const entry of [...records.history].reverse()) {
    const model = { ...entry.model, workspaceId, versionId: versionIds.get(entry.model.versionId)! };
    const { approval, ...item } = entry.item;
    const imported: JourneyHistory = { model, preparation: entry.preparation, reviewSource: 'archive', item: { ...item, approval: { ...approval, fingerprint: journeyFingerprint(model, item) } } };
    database.prepare('INSERT INTO journey_approvals VALUES (?, ?, ?, ?)')
      .run(workspaceId, item.id, item.version, JSON.stringify(imported));
  }
  for (const set of [...records.parameterSets].reverse()) {
    database.prepare('INSERT INTO journey_parameter_sets VALUES (?, ?, ?, ?, ?, ?)')
      .run(workspaceId, set.caseId, set.caseVersion, set.id, set.version, JSON.stringify(set));
  }
}

function parsePayload<T>(row: unknown): T {
  return JSON.parse((row as { payload: string }).payload) as T;
}

function persistDraft(workspaceId: string, draft: SavedJourneyDraft) {
  database.prepare(`
    INSERT INTO journey_drafts VALUES (?, ?, ?)
    ON CONFLICT (workspace_id, case_id) DO UPDATE SET payload = excluded.payload
  `).run(workspaceId, draft.id, JSON.stringify(draft));
  return draft;
}

function saveJourneyPreparationCatalog(workspaceId: string, input: unknown) {
  const catalog = preparationCatalogSchema.parse(input);
  database.prepare(`INSERT INTO journey_preparation_catalogs (workspace_id, payload) VALUES (?, ?)
    ON CONFLICT (workspace_id) DO UPDATE SET payload = excluded.payload`).run(workspaceId, JSON.stringify(catalog));
  return catalog;
}

export function listJourneyRecords(workspaceId: string) {
  const preparation = database.prepare('SELECT payload FROM journey_preparation_catalogs WHERE workspace_id = ?').get(workspaceId);
  return {
    ...(preparation ? { preparationCatalog: parsePayload<JourneyDraft['preparation']>(preparation) } : {}),
    drafts: database.prepare('SELECT payload FROM journey_drafts WHERE workspace_id = ? ORDER BY rowid')
      .all(workspaceId).map(parsePayload<SavedJourneyDraft>),
    history: database.prepare('SELECT payload FROM journey_approvals WHERE workspace_id = ? ORDER BY rowid DESC')
      .all(workspaceId).map(parsePayload<JourneyHistory>),
    parameterSets: database.prepare('SELECT payload FROM journey_parameter_sets WHERE workspace_id = ? ORDER BY rowid DESC')
      .all(workspaceId).map(parsePayload<JourneyParameterSet>)
  };
}

export function validateParameterValues(item: ApprovedJourney, values: JourneyParameterSet['values']) {
  if (Object.keys(values).length !== Object.keys(item.parameters).length) throw new Error('Fill all declared parameters.');
  for (const [name, { type, minimum, maximum }] of Object.entries(item.parameters)) {
    const value = values[name];
    if (!Object.hasOwn(values, name) || !matchesJourneyScalar(value, type)
      || (typeof value === 'number' && (value < (minimum ?? -Infinity) || value > (maximum ?? Infinity)))) {
      throw new Error(`Invalid value for parameter ${name}.`);
    }
  }
}
