import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  caseKey, setKey, journeyBodySchema, journeyDraftSchema, journeyId, journeyParameterSetInput, matchesJourneyScalar, preparationCatalogSchema,
  type ApprovedJourney, type JourneyDraft, type JourneyHistory, type JourneyModel,
  type JourneyParameterSet, type JourneyReviewSource, type SavedJourneyDraft
} from '../contracts/journeyAcceptance';
import { database } from './database';
import { buildJourneyCatalog, validateJourneyDraft } from './journeyModelValidation';
import { createModelingWorkspaceVersion, readModelingWorkspace, readModelingWorkspaceVersion } from './modelingWorkspaceRepository';

database.exec(`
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

function snapshot(workspaceId: string, versionId: string) {
  const version = readModelingWorkspaceVersion(workspaceId, versionId);
  if (!version) throw new Error('Choose a saved version of this workspace.');
  return {
    dsl: version.dsl,
    model: { workspaceId, versionId, sourceSha256: createHash('sha256').update(version.dsl).digest('hex') }
  };
}

export function journeyCatalogForVersion(workspaceId: string, versionId: string) {
  const { dsl, model } = snapshot(workspaceId, versionId);
  return { model, catalog: buildJourneyCatalog(dsl) };
}

export function saveCurrentJourneyModelVersion(workspaceId: string) {
  const workspace = readModelingWorkspace(workspaceId);
  if (!workspace) throw new Error('Choose a modeling workspace.');
  buildJourneyCatalog(workspace.dsl);
  return database.transaction(() => {
    const current = readModelingWorkspace(workspaceId);
    if (!current || current.dsl !== workspace.dsl) {
      throw new Error('The current model changed. Try saving the version again.');
    }
    if (current.headVersionId) {
      const version = readModelingWorkspaceVersion(workspaceId, current.headVersionId);
      if (version?.dsl === current.dsl) return version;
    }
    return createModelingWorkspaceVersion(workspaceId, { message: 'Saved for journey acceptance' })!.version;
  }).immediate();
}

function parsePayload<T>(row: unknown): T {
  return JSON.parse((row as { payload: string }).payload) as T;
}

function readDraft(workspaceId: string, caseId: string) {
  const row = database.prepare('SELECT payload FROM journey_drafts WHERE workspace_id = ? AND case_id = ?')
    .get(workspaceId, caseId);
  return row ? parsePayload<SavedJourneyDraft>(row) : undefined;
}

function persistDraft(workspaceId: string, draft: SavedJourneyDraft) {
  database.prepare(`
    INSERT INTO journey_drafts VALUES (?, ?, ?)
    ON CONFLICT (workspace_id, case_id) DO UPDATE SET payload = excluded.payload
  `).run(workspaceId, draft.id, JSON.stringify(draft));
  return draft;
}

export function saveJourneyPreparationCatalog(workspaceId: string, input: unknown) {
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

export function saveJourneyDraft(workspaceId: string, input: unknown) {
  const draft = journeyDraftSchema.parse(input);
  snapshot(workspaceId, draft.versionId);
  return database.transaction(() => {
    const current = readDraft(workspaceId, draft.id);
    if ((current ? current.revision : 0) !== draft.revision) {
      throw new Error('This draft changed in another session. Reload before editing it again.');
    }
    return persistDraft(workspaceId, { ...draft, revision: draft.revision + 1, submitted: false });
  }).immediate();
}

export function reviewJourney(workspaceId: string, caseId: string, revision: number,
  reviewer?: string, reviewSource: JourneyReviewSource = 'local'
) {
  journeyId.parse(caseId);
  const initial = readDraft(workspaceId, caseId);
  if (!initial || initial.revision !== revision) throw new Error('Reload the saved draft before review.');
  if (reviewer !== undefined && (!reviewer.trim() || reviewer.trim().length > 160)) {
    throw new Error('Enter a reviewer name of at most 160 characters.');
  }
  if (reviewer !== undefined && !initial.submitted) throw new Error('Submit this saved revision for review before approving it.');
  const { model, catalog } = journeyCatalogForVersion(workspaceId, initial.versionId);
  validateJourneyDraft(initial, catalog);
  return database.transaction(() => {
    const current = readDraft(workspaceId, caseId);
    if (!current || current.revision !== revision) throw new Error('The draft has changed. Reload before review.');
    if (reviewer === undefined) {
      const last = database.prepare(`SELECT payload FROM journey_approvals WHERE workspace_id = ? AND case_id = ?
        ORDER BY version DESC LIMIT 1`).get(workspaceId, caseId);
      if (last) {
        const { model: previous, reviewSource: previousSource, item: { id, version, approval, ...body } } = parsePayload<JourneyHistory>(last);
        if ((reviewSource !== 'proxy' || previousSource === 'proxy') &&
            previous.versionId === current.versionId && canonicalJson(body) === canonicalJson(current.body)) {
          throw new Error('This case content is already approved for the selected model version.');
        }
      }
      return persistDraft(workspaceId, { ...current, submitted: true, revision: revision + 1 });
    }
    if (!current.submitted) throw new Error('Submit this saved revision for review before approving it.');
    const { version } = database.prepare(`SELECT COALESCE(MAX(version), 0) + 1 AS version
      FROM journey_approvals WHERE workspace_id = ? AND case_id = ?`).get(workspaceId, caseId) as { version: number };
    const item = { id: caseId, version, ...current.body };
    const approved: JourneyHistory = {
      model, preparation: current.preparation, reviewSource, item: { ...item, approval: { reviewer: reviewer.trim(), reviewedAt: new Date().toISOString(),
        fingerprint: journeyFingerprint(model, item) } }
    };
    database.prepare('INSERT INTO journey_approvals VALUES (?, ?, ?, ?)')
      .run(workspaceId, caseId, version, JSON.stringify(approved));
    persistDraft(workspaceId, { ...current, submitted: false, revision: revision + 1 });
    return approved;
  }).immediate();
}

export function saveJourneyParameterSet(workspaceId: string, input: unknown) {
  const set = journeyParameterSetInput.parse(input);
  return database.transaction(() => {
    const raw = database.prepare('SELECT payload FROM journey_approvals WHERE workspace_id = ? AND case_id = ? AND version = ?')
      .get(workspaceId, set.caseId, set.caseVersion);
    if (!raw) throw new Error('Choose an approved case version.');
    const { item } = parsePayload<JourneyHistory>(raw);
    validateParameterValues(item, set.values);
    const { version } = database.prepare(`SELECT COALESCE(MAX(version), 0) + 1 AS version FROM journey_parameter_sets
      WHERE workspace_id = ? AND case_id = ? AND case_version = ? AND set_id = ?`)
      .get(workspaceId, set.caseId, set.caseVersion, set.id) as { version: number };
    const saved = { ...set, version };
    database.prepare('INSERT INTO journey_parameter_sets VALUES (?, ?, ?, ?, ?, ?)')
      .run(workspaceId, set.caseId, set.caseVersion, set.id, version, JSON.stringify(saved));
    return saved;
  }).immediate();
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

export function exportJourneyCases(workspaceId: string, versionId: string, cases: string[], sets: string[], requireVerified = false) {
  const { model } = journeyCatalogForVersion(workspaceId, versionId);
  const records = listJourneyRecords(workspaceId);
  const approved = records.history.filter(entry => entry.model.versionId === versionId && cases.includes(caseKey(entry.item))
    && (!requireVerified || entry.reviewSource === 'proxy'));
  if (!cases.length || approved.length !== cases.length) throw new Error('Select approved cases from the same model version.');
  const selected = records.parameterSets.filter(set => cases.includes(`${set.caseId}@${set.caseVersion}`) && sets.includes(setKey(set)));
  if (selected.length !== sets.length) throw new Error('Select parameter sets from the chosen case versions.');
  return { schemaVersion: 1, model, cases: approved.map(entry => entry.item), parameterSets: selected };
}
