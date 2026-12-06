import { z } from 'zod';

const segment = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/)
  .refine(name => !['constructor', 'prototype'].includes(name), 'Reserved name');
export const journeyId = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]*$/);
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const int = z.number().int().min(-2147483648).max(2147483647);
const positive = z.number().int().positive();
export const parameterTypes = ['String', 'Int', 'Boolean', 'UUID'] as const;
const parameter = z.strictObject({ type: z.enum(parameterTypes), minimum: int.optional(), maximum: int.optional() })
  .refine(p => (p.type === 'Int' || (p.minimum === undefined && p.maximum === undefined))
    && (p.minimum ?? -Infinity) <= (p.maximum ?? Infinity), 'Invalid parameter bounds');

const binding = z.union([
  z.strictObject({ literal: scalar }), z.strictObject({ parameter: segment }),
  z.strictObject({ output: z.strictObject({ step: journeyId, path: z.array(segment) }) }),
  z.strictObject({ item: z.array(segment) })
]);
const inputs = z.record(segment, binding);
const rowId = { id: journeyId };
const prepare = z.strictObject({ ...rowId, kind: z.literal('prepare'), flow: journeyId, inputs });
const command = z.strictObject({ ...rowId, kind: z.literal('command'), elementId: journeyId, inputs, target: binding.optional() });
const observe = z.strictObject({
  ...rowId, kind: z.literal('observe'), elementId: journeyId,
  match: z.array(z.strictObject({ field: segment, operator: z.enum(['equals', 'specified']).optional(), value: binding })),
  count: binding, fields: inputs.optional(), nonNullFields: z.array(segment).optional(),
  target: binding.optional(), timeoutMs: positive.optional()
});
const compare = z.strictObject({ ...rowId, kind: z.literal('compare'), left: binding, right: binding,
  operator: z.literal('equals'), nonNull: z.boolean() });
const foreach = z.strictObject({ ...rowId, kind: z.literal('foreach'), items: binding, rows: z.array(z.union([observe, compare])) });

const flowScalar = z.strictObject({ type: z.enum([...parameterTypes, 'Number']), minimum: int.optional(), maximum: int.optional() });
const flowCollection = z.strictObject({ items: z.record(segment, flowScalar) });
const flowSchema = z.object({
  id: journeyId, title: z.string().min(1), inputs: z.record(segment, parameter),
  outputs: z.record(segment, z.union([flowScalar, flowCollection]))
});
export const preparationCatalogSchema = z.object({ schemaVersion: z.literal(1), flows: z.array(flowSchema) })
  .refine(({ flows }) => new Set(flows.map(flow => flow.id)).size === flows.length, 'Duplicate preparation flow IDs');

export const journeyBodySchema = z.strictObject({
  title: z.string().max(160), intent: z.string().max(10000), parameters: z.record(segment, parameter),
  given: z.array(z.union([prepare, command, observe])),
  when: z.array(command),
  then: z.array(z.union([observe, compare, foreach]))
});
export const journeyDraftSchema = z.strictObject({
  id: journeyId, versionId: z.string().min(1), revision: z.number().int().nonnegative(),
  body: journeyBodySchema, preparation: preparationCatalogSchema
});
export const journeyParameterSetInput = z.strictObject({
  id: journeyId, caseId: journeyId, caseVersion: positive, values: z.record(segment, scalar)
});

export type JourneyBinding = z.infer<typeof binding>;
export type JourneyBody = z.infer<typeof journeyBodySchema>;
export type JourneyDraft = z.infer<typeof journeyDraftSchema>;
export type JourneyRow = JourneyBody['given'][number] | JourneyBody['then'][number];
export type JourneyScalar = z.infer<typeof scalar>;
export type JourneyParameter = z.infer<typeof parameter>;
export type JourneyFlow = z.infer<typeof flowSchema>;
export type JourneyParameterSet = z.infer<typeof journeyParameterSetInput> & { version: number };
export type JourneyApproval = { reviewer: string; reviewedAt: string; fingerprint: string };
export type JourneyModel = { workspaceId: string; versionId: string; sourceSha256: string };
export type ApprovedJourney = JourneyBody & { id: string; version: number; approval: JourneyApproval };
export type JourneyReviewSource = 'local' | 'proxy' | 'archive';
export type JourneyHistory = { model: JourneyModel; item: ApprovedJourney; preparation: JourneyDraft['preparation'];
  reviewSource?: JourneyReviewSource };
export type SavedJourneyDraft = JourneyDraft & { submitted: boolean };

export type JourneyValue = {
  type?: string;
  nullable?: boolean;
  minimum?: number;
  maximum?: number;
  options?: JourneyScalar[];
  fields?: Record<string, JourneyValue>;
  items?: JourneyValue;
};
export type JourneyField = { name: string; value: JourneyValue; required?: boolean; filter?: boolean; key?: boolean };
export type JourneyOperation = {
  id: string; label: string; fields: JourneyField[]; output?: JourneyValue; relatedObservations?: string[];
};
export type JourneyCatalog = { commands: JourneyOperation[]; observations: JourneyOperation[] };

export function preparationOutput(flow: JourneyFlow): JourneyValue {
  return { fields: Object.fromEntries(Object.entries(flow.outputs).map(([name, field]) =>
    [name, 'items' in field ? { items: { fields: field.items } } : field])) };
}

export function resolveJourneyPath(source: JourneyValue | undefined, path: string[]): JourneyValue | undefined {
  return path.reduce<JourneyValue | undefined>((value, part) => value?.fields && Object.hasOwn(value.fields, part)
    ? value.fields[part] : undefined, source);
}

export function journeyRowOutput(row: JourneyRow, catalog: JourneyCatalog, flows: JourneyFlow[]): JourneyValue | undefined {
  if (row.kind === 'prepare') {
    const flow = flows.find(candidate => candidate.id === row.flow);
    return flow && preparationOutput(flow);
  }
  if (row.kind === 'command') return catalog.commands.find(op => op.id === row.elementId)?.output;
  if (row.kind === 'observe' && 'literal' in row.count && row.count.literal === 1) {
    return catalog.observations.find(op => op.id === row.elementId)?.output;
  }
}

export function matchesJourneyScalar(value: JourneyScalar, type?: string): boolean {
  switch (type) {
    case 'String': return typeof value === 'string';
    case 'Int': return int.safeParse(value).success;
    case 'Boolean': return typeof value === 'boolean';
    case 'UUID': return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
    case 'Number': return typeof value === 'number' && Number.isFinite(value);
    default: return false;
  }
}

export const caseKey = (item: Pick<ApprovedJourney, 'id' | 'version'>) => `${item.id}@${item.version}`;
export const setKey = (set: JourneyParameterSet) => `${set.caseId}@${set.caseVersion}/${set.id}@${set.version}`;
