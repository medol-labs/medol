import type { EmModel } from './model';
import { allContextSlices } from './dslParser';
import { resolveAiPort, type AiPortBinding } from './aiPort';

type AiConsumer = AiPortBinding & { context: string; command: string };

const inferenceBinding = {
  context: 'ModelInference',
  // A second input form for the same decision, not an independent binding lifecycle.
  entry: 'DefineIntegratedBinding',
  command: 'DefineBinding',
  event: 'BindingDefined',
  inputs: ['capabilityId', 'modelRevisionId', 'revision', 'executionMode', 'timeoutSeconds', 'maxAttempts'],
  fromCapability: ['operation', 'schemaDigest'],
  fromRoute: ['providerKey', 'modelVersion', 'supportsCancellation'],
  snapshotEvents: ['BindingDefined', 'BindingActivated', 'BindingDisabled', 'InferenceTaskCreated', 'InferenceCompleted'],
  callId: 'attemptId',
  requiresActualVersion: true,
  modes: {
    SYNC: { submissionActions: ['Invoke', 'Submit'] },
    ASYNC: { submissionActions: ['Submit'], requires: ['Observe'], requiresLookupByCallId: true }
  }
} as const;

export interface ModelIntegrationContract {
  context: 'ModelIntegration';
  serviceCatalog: 'ModelServiceCatalog';
  modelCatalog: 'RemoteModelCatalog';
  revisionField: 'modelRevisionId';
  snapshotType: 'ModelRouteSnapshot';
  deployments: Array<{
    name: string;
    ai?: {
      ports: AiConsumer[];
      callId: 'invocationId';
      actions: { model: ['Invoke']; externalAgent: ['Submit', 'Observe'] };
    };
    inference?: typeof inferenceBinding;
  }>;
}

// Directory eligibility is local to the executing context, not the imported AI marker.
// Optional provider declarations assert locality and narrow the eligible consumer list.
export function resolveModelIntegration(model: EmModel): ModelIntegrationContract | undefined {
  const imports = model.capabilityImports ?? [];
  const directories = imports.filter(i => i.name === 'ModelIntegration');
  const extensions = model.capabilityExtensions.filter(e =>
    directories.some(i => e.target === i.name || e.target === i.alias));
  const requested = new Set<string>();
  for (const extension of model.capabilityExtensions) {
    for (const provider of extension.providers) {
      const {kind, source, mappings} = provider;
      if (!extensions.includes(extension)) {
        if (kind === 'aiOperation' || kind === 'inferenceBinding') {
          throw new Error(`ModelIntegration: ${kind} requires a model-integration import matching ${extension.target}.`);
        }
        continue;
      }
      if (!['aiOperation', 'inferenceBinding'].includes(kind) || !source || Object.keys(mappings).length) {
        throw new Error('ModelIntegration: expected aiOperation or inferenceBinding from Context.Command without field mappings.');
      }
      const key = kind + ':' + source;
      if (requested.has(key)) throw new Error(`ModelIntegration: duplicate provider ${source}.`);
      requested.add(key);
    }
  }
  if (!directories.length) return;
  if (imports.some(i => i.name === 'TenantManagement')) {
    throw new Error('ModelIntegration: tenant isolation is not supported for the shared model directory.');
  }
  const local = model.deployments.filter(d => d.contexts.includes('ModelIntegration'));
  const deployments: ModelIntegrationContract['deployments'] = [];
  const matched = new Set<string>();
  for (const deployment of local) {
    const ports: AiConsumer[] = [];
    for (const context of model.contexts) {
      if (!deployment.contexts.includes(context.name)) continue;
      for (const slice of allContextSlices(context)) {
        if (!slice.aiPort) continue;
        const binding = resolveAiPort(slice, model);
        if (!binding) continue;
        const command = slice.elements.find(e => e.kind === 'command')!.name;
        const key = 'aiOperation:' + context.name + '.' + command;
        if (requested.size && !requested.has(key)) continue;
        matched.add(key);
        ports.push({context: context.name, command, ...binding});
      }
    }
    const entry: ModelIntegrationContract['deployments'][number] = {name: deployment.name};
    if (ports.length) {
      entry.ai = {ports, callId: 'invocationId', actions: {model: ['Invoke'], externalAgent: ['Submit', 'Observe']}};
    }
    const inferenceKey = 'inferenceBinding:ModelInference.DefineBinding';
    if (imports.some(i => i.name === 'ModelInference') && deployment.contexts.includes('ModelInference')
        && (!requested.size || requested.has(inferenceKey))) {
      matched.add(inferenceKey);
      entry.inference = inferenceBinding;
    }
    deployments.push(entry);
  }
  for (const key of requested) {
    if (!matched.has(key)) {
      throw new Error(`ModelIntegration: ${key} must reference an AI port command or ModelInference.DefineBinding in the same deployment as the directory.`);
    }
  }
  return {
    context: 'ModelIntegration', serviceCatalog: 'ModelServiceCatalog', modelCatalog: 'RemoteModelCatalog',
    revisionField: 'modelRevisionId', snapshotType: 'ModelRouteSnapshot', deployments
  };
}
