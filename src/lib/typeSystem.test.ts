import assert from 'node:assert/strict';
import test from 'node:test';
import { modelToCodegenModel } from './codegenModel';
import { codegenModelToConfig } from './codegenToConfig';
import { configToDsl } from './configToDsl';
import { parseMedol, parseMedolSources } from './dslParser';
import { parseMedolFile, type MedolProjectFileSystem } from './medolProject';
import { resolveBuiltinMedolImport } from './builtinMedolModels';

test('parses enums and structured value objects', () => {
  const model = parseMedol(`
    context Orders {
      enum OrderStatus {
        Draft
        Submitted
      }
      value Address {
        street: String
        city: String
      }
      slice SubmitOrder {
        command SubmitOrder {
          status: OrderStatus
          address: Address
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert.deepEqual(
    model.contexts[0].valueTypes.map((type) => ({
      name: type.name,
      kind: type.kind,
      values: type.values,
      fields: type.fields.map((field) => field.name)
    })),
    [
      { name: 'OrderStatus', kind: 'enum', values: ['Draft', 'Submitted'], fields: [] },
      { name: 'Address', kind: 'object', values: [], fields: ['street', 'city'] }
    ]
  );
});

test('parses optional list fields and preserves codegen cardinality', () => {
  const model = parseMedol(`
    context Features {
      value FeatureDefinition {
        shape: Int[]?
      }
      slice DefineFeature {
        command DefineFeature {
          shape: Int[]?
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert.equal(model.contexts[0].valueTypes[0].fields[0].cardinality, 'OptionalList');

  const codegen = modelToCodegenModel(model);
  assert.equal(codegen.slices[0].commands[0].fields[0].cardinality, 'Multiple');
  assert.equal(codegen.slices[0].commands[0].fields[0].optional, true);

  const roundTripDsl = configToDsl({
    context: 'Features',
    slices: [{
      title: 'DefineFeature',
      commands: [{
        title: 'DefineFeature',
        fields: [{
          name: 'shape',
          type: 'Int',
          cardinality: 'Multiple',
          optional: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /shape: Int\[\]\?/);
});

test('preserves automation capability use metadata', () => {
  const model = parseMedol(`
    context DataExchange {
      slice DataExportJob {
        command MarkDataExportProcessing {
          dataExportJobId: UUID id
        }

        command CompleteDataExport {
          dataExportJobId: UUID id
        }

        command FailDataExport {
          dataExportJobId: UUID id
        }

        event DataExportRequested {
          dataExportJobId: UUID id
        }

        automation ExecuteDataExport {
          on DataExportRequested
          uses PlatformDataExchange.export
          emits MarkDataExportProcessing
          emits CompleteDataExport
          emits FailDataExport
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const processor = codegen.slices[0].processors[0];
  assert.equal(processor.metadata?.on, 'DataExportRequested');
  assert.equal(processor.metadata?.uses, 'PlatformDataExchange.export');
  assert.equal(processor.metadata?.emits, 'MarkDataExportProcessing');
  assert.equal(processor.metadata?.emits2, 'CompleteDataExport');
  assert.equal(processor.metadata?.emits3, 'FailDataExport');

  const roundTripDsl = configToDsl(codegenModelToConfig(codegen));
  assert.match(roundTripDsl, /uses PlatformDataExchange\.export/);
});

test('parses command client effects and preserves codegen client effect metadata', () => {
  const model = parseMedol(`
    context ModelRepository {
      slice DownloadModelArtifact {
        ui ModelRepositoryScreen confirm
        command DownloadModelArtifact {
          clientEffect download {
            uriField downloadUri
            filenameField modelName
            extensionFrom modelFormat
          }
          modelId: UUID
          result {
            downloadUri: String
          }
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const command = model.contexts[0].slices[0].elements.find((element) => element.kind === 'command' && element.name === 'DownloadModelArtifact');
  assert.deepEqual(command?.clientEffect, {
    type: 'download',
    options: {
      uriField: 'downloadUri',
      filenameField: 'modelName',
      extensionFrom: 'modelFormat'
    }
  });

  const codegen = modelToCodegenModel(model);
  assert.deepEqual(codegen.slices[0].commands[0].clientEffect, {
    type: 'download',
    options: {
      uriField: 'downloadUri',
      filenameField: 'modelName',
      extensionFrom: 'modelFormat'
    }
  });
  assert.equal(codegen.slices[0].commands[0].ui?.type, 'confirm');
});

test('parses command client effects without metadata block', () => {
  const model = parseMedol(`
    context FileUpload {
      slice DownloadFile {
        ui UploadedFileCatalogScreen confirm
        command DownloadFile {
          clientEffect download
          fileId: UUID id technical
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const command = model.contexts[0].slices[0].elements.find((element) => element.kind === 'command' && element.name === 'DownloadFile');
  assert.deepEqual(command?.clientEffect, {
    type: 'download',
    options: {}
  });

  const codegen = modelToCodegenModel(model);
  assert.deepEqual(codegen.slices[0].commands[0].clientEffect, {
    type: 'download'
  });
});

test('parses display field attribute and preserves it for code generation', () => {
  const model = parseMedol(`
    context Catalogs {
      slice DatasetCatalog {
        readmodel DatasetCapability[] {
          datasetId: UUID id technical
          organizationName: String
          datasetName: String display
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const field = model.contexts[0].slices[0].elements[0].fields.find((item) => item.name === 'datasetName');
  assert(field);
  assert(field.attributes.includes('display'));

  const codegen = modelToCodegenModel(model);
  const codegenField = codegen.slices[0].readmodels[0].fields.find((item) => item.name === 'datasetName');
  assert.equal(codegenField?.display, true);

  const roundTripDsl = configToDsl({
    context: 'Catalogs',
    slices: [{
      title: 'DatasetCatalog',
      readmodels: [{
        title: 'DatasetCapability',
        fields: [{
          name: 'datasetName',
          type: 'String',
          cardinality: 'Single',
          optional: false,
          display: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /datasetName: String display/);
});

test('parses sync read models with source aliases and preserves them for code generation', () => {
  const model = parseMedol(`
    context DatasetGovernance {
      slice FeatureSchemaCatalog {
        readmodel FeatureSchemaCatalog[] {
          featureSchemaId: UUID id
          featureDomain: String display
          version: String
          schemaStatus: String
        }
      }
    }

    context RuntimeAgentOperations {
      slice AgentFeatureSchemaCatalog {
        sync readmodel AgentFeatureSchemaCatalog[] from DatasetGovernance.FeatureSchemaCatalog where organizationId = sync.organizationId {
          featureSchemaId: UUID id
          featureDomain: String display
          featureSchemaVersion: String from version
          schemaStatus: String
          syncedAt: DateTime
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const runtimeContext = model.contexts.find((context) => context.name === 'RuntimeAgentOperations');
  const readmodel = runtimeContext?.slices[0].elements[0];
  assert(readmodel);
  assert.equal(readmodel.sync, true);
  assert.equal(readmodel.syncSource, 'DatasetGovernance.FeatureSchemaCatalog');
  assert.deepEqual(readmodel.syncFilters, [{ target: 'organizationId', source: 'sync.organizationId' }]);
  assert.equal(readmodel.fields.find((field) => field.name === 'featureSchemaVersion')?.mapping?.sources[0], 'version');
  assert.equal(readmodel.fields.find((field) => field.name === 'syncedAt')?.mapping, undefined);

  const codegen = modelToCodegenModel(model);
  const codegenReadmodel = codegen.slices
    .find((slice) => slice.context === 'RuntimeAgentOperations')
    ?.readmodels[0];
  assert(codegenReadmodel);
  assert.equal(codegenReadmodel.sync, true);
  assert.equal(codegenReadmodel.syncSource, 'DatasetGovernance.FeatureSchemaCatalog');
  assert.deepEqual(codegenReadmodel.syncFilters, [{ target: 'organizationId', source: 'sync.organizationId' }]);
  assert.equal(
    codegenReadmodel.fields.find((field) => field.name === 'featureSchemaVersion')?.source?.from[0],
    'version'
  );
  assert.deepEqual(codegenReadmodel.fields.find((field) => field.name === 'featureDomain')?.source, {
    kind: 'direct',
    from: ['featureDomain']
  });
  assert.equal(codegenReadmodel.fields.find((field) => field.name === 'syncedAt')?.source, undefined);

  const roundTripDsl = configToDsl({
    context: 'RuntimeAgentOperations',
    slices: [{
      title: 'AgentFeatureSchemaCatalog',
      readmodels: [{
        title: 'AgentFeatureSchemaCatalog',
        listElement: true,
        sync: true,
        syncSource: 'DatasetGovernance.FeatureSchemaCatalog',
        syncFilters: [{ target: 'organizationId', source: 'sync.organizationId' }],
        fields: [{
          name: 'featureSchemaId',
          type: 'UUID',
          cardinality: 'Single',
          optional: false,
          idAttribute: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /sync readmodel AgentFeatureSchemaCatalog\[\] from DatasetGovernance\.FeatureSchemaCatalog where organizationId = sync\.organizationId/);
});

test('parses projection eligibility conditions and preserves them for code generation', () => {
  const model = parseMedol(`
    context TrainingSelection {
      enum DatasetStatus {
        Draft
        Approved
      }
      enum RuntimeStatus {
        Offline
        Online
      }
      slice SelectTrainingDataset {
        projection Dataset {
          datasetId: UUID id
          status: DatasetStatus
        }
        projection Runtime {
          runtimeId: UUID id
          status: RuntimeStatus
        }
        projection SelectableDataset[] {
          datasetId: UUID id
          runtimeId: UUID
          qualificationLevel: Int
          eligible when {
            Dataset.status == Approved
            Runtime.status == Online
            SelectableDataset.qualificationLevel >= 3
          }
          eligible for EvaluationSelection when {
            Dataset.status == Approved
            SelectableDataset.qualificationLevel >= 5
          }
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const readmodel = model.contexts[0].slices[0].elements.find((element) => element.name === 'SelectableDataset');
  assert.deepEqual(readmodel?.eligibility, [
    {
      operator: 'AND',
      conditions: [
        { left: 'Dataset.status', operator: '==', right: 'Approved' },
        { left: 'Runtime.status', operator: '==', right: 'Online' },
        { left: 'SelectableDataset.qualificationLevel', operator: '>=', right: 3 }
      ]
    },
    {
      profile: 'EvaluationSelection',
      operator: 'AND',
      conditions: [
        { left: 'Dataset.status', operator: '==', right: 'Approved' },
        { left: 'SelectableDataset.qualificationLevel', operator: '>=', right: 5 }
      ]
    }
  ]);
  assert.equal(readmodel?.metadata?.eligibleWhen, 'Dataset.status == Approved');
  assert.equal(readmodel?.metadata?.eligibleWhen2, 'Runtime.status == Online');
  assert.equal(readmodel?.metadata?.['eligibleFor:EvaluationSelection'], 'Dataset.status == Approved');
  assert.equal(readmodel?.metadata?.['eligibleFor:EvaluationSelection2'], 'SelectableDataset.qualificationLevel >= 5');

  const codegen = modelToCodegenModel(model);
  const codegenReadmodel = codegen.slices[0].readmodels.find((element) => element.name === 'SelectableDataset');
  assert.deepEqual(codegenReadmodel?.eligibility, readmodel?.eligibility);

  const roundTripDsl = configToDsl(codegenModelToConfig(codegen));
  assert.match(roundTripDsl, /eligible when \{\s+Dataset\.status == Approved/s);
  assert.match(roundTripDsl, /eligible for EvaluationSelection when \{\s+Dataset\.status == Approved/s);
  assert.match(roundTripDsl, /SelectableDataset\.qualificationLevel >= 5/);
});

test('preserves qualified eligibility references separately from string literals', () => {
  const model = parseMedol(`
    context Catalogs {
      slice Entries {
        readmodel EntryCatalog[] {
          entryId: UUID id
          currentValue: String
          expectedValue: String
          eligible when {
            EntryCatalog.currentValue == EntryCatalog.expectedValue
            EntryCatalog.currentValue != "qualified.value"
          }
        }
      }
    }
  `);
  assert.deepEqual(model.diagnostics, []);
  const eligibility = modelToCodegenModel(model).slices.flatMap((slice) => slice.readmodels)[0].eligibility!;
  assert.equal(eligibility[0].conditions[0].rightReference, 'EntryCatalog.expectedValue');
  assert.equal(eligibility[0].conditions[1].right, 'qualified.value');
  assert.equal(eligibility[0].conditions[1].rightReference, undefined);
});

test('parses access policies and preserves read model access overrides', () => {
  const model = parseMedol(`
    access policy DefaultAccess {
      RuntimeMonitoring.RuntimeIdentityCatalog.organizationId
    }
    access policy PublicAccess {
    }
    default access DefaultAccess

    context RuntimeMonitoring {
      slice RuntimeCatalogs {
        projection RuntimeIdentityCatalog[] {
          runtimeId: UUID id
          organizationId: UUID
        }
        projection RuntimePublicCatalog[] {
          access PublicAccess
          runtimeId: UUID id
          runtimeName: String
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert.equal(model.defaultAccessPolicy, 'DefaultAccess');
  assert.deepEqual(model.accessPolicies.map((policy) => policy.name), ['DefaultAccess', 'PublicAccess']);
  assert.deepEqual(model.accessPolicies[0].rules, [{
    kind: 'fields',
    fields: ['RuntimeMonitoring.RuntimeIdentityCatalog.organizationId']
  }]);
  assert.deepEqual(model.accessPolicies[1].rules, []);

  const readmodel = model.contexts[0].slices[0].elements.find((element) => element.name === 'RuntimePublicCatalog');
  assert.equal(readmodel?.accessPolicy, 'PublicAccess');

  const codegen = modelToCodegenModel(model);
  assert.equal(codegen.defaultAccessPolicy, 'DefaultAccess');
  assert.deepEqual(codegen.accessPolicies?.map((policy) => policy.name), ['DefaultAccess', 'PublicAccess']);
  const defaultedCodegenReadmodel = codegen.slices[0].readmodels.find((element) => element.name === 'RuntimeIdentityCatalog');
  assert.equal(defaultedCodegenReadmodel?.accessPolicy, 'DefaultAccess');
  const codegenReadmodel = codegen.slices[0].readmodels.find((element) => element.name === 'RuntimePublicCatalog');
  assert.equal(codegenReadmodel?.accessPolicy, 'PublicAccess');

  const roundTripDsl = configToDsl(codegenModelToConfig(codegen));
  assert.match(roundTripDsl, /access policy DefaultAccess \{\s+RuntimeMonitoring\.RuntimeIdentityCatalog\.organizationId\s+\}/s);
  assert.match(roundTripDsl, /access policy PublicAccess \{\s+\}/s);
  assert.match(roundTripDsl, /default access DefaultAccess/);
  assert.doesNotMatch(roundTripDsl, /readmodel RuntimeIdentityCatalog\[\] \{\s+access DefaultAccess/s);
  assert.match(roundTripDsl, /readmodel RuntimePublicCatalog\[\] \{\s+access PublicAccess/s);
});

test('reports invalid access policy declarations', () => {
  const model = parseMedol(`
    access policy InvalidAccess {
      organizationId
    }
    access policy PublicAccess {
    }
    default access MissingAccess

    context RuntimeMonitoring {
      slice RuntimeCatalogs {
        projection RuntimeIdentityCatalog[] {
          access UnknownAccess
          runtimeId: UUID id
        }
        projection RuntimePublicCatalog[] {
          access PublicAccess
          access InvalidAccess
          runtimeId: UUID id
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, [
    'Access policy InvalidAccess: field organizationId must include context, entity, and field name.',
    'Default access policy MissingAccess is not defined.',
    'Projection RuntimeIdentityCatalog access policy UnknownAccess is not defined.',
    'Projection RuntimePublicCatalog can declare at most one access policy.'
  ]);
});

test('parses domain-scoped default access policies', () => {
  const model = parseMedol(`
    domain Platform {
      access policy DefaultAccess {
        RuntimeMonitoring.RuntimeIdentityCatalog.organizationId, RuntimeMonitoring.RuntimeIdentityCatalog.runtimeInfrastructureId
      }
      default access DefaultAccess

      context RuntimeMonitoring {
        slice RuntimeCatalogs {
          projection RuntimeIdentityCatalog[] {
            runtimeId: UUID id
            organizationId: UUID
          }
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert.equal(model.domains[0].defaultAccessPolicy, 'DefaultAccess');
  assert.equal(model.defaultAccessPolicy, undefined);
  assert.equal(model.accessPolicies[0].domain, 'Platform');
  assert.deepEqual(model.accessPolicies[0].rules, [{
    kind: 'fields',
    fields: [
      'RuntimeMonitoring.RuntimeIdentityCatalog.organizationId',
      'RuntimeMonitoring.RuntimeIdentityCatalog.runtimeInfrastructureId'
    ]
  }]);
  const codegen = modelToCodegenModel(model);
  assert.equal(codegen.domains?.[0]?.defaultAccessPolicy, 'DefaultAccess');
  assert.equal(codegen.slices[0].readmodels[0].accessPolicy, 'DefaultAccess');
});

test('allows eligible as a read model field name', () => {
  const model = parseMedol(`
    context TrainingSelection {
      slice TrainingParticipantEligibility {
        projection TrainingParticipantEligibility {
          participantId: UUID id
          eligible: Boolean
          ineligibleReasons: String[]
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const readmodel = model.contexts[0].slices[0].elements[0];
  assert.equal(readmodel.fields.find((field) => field.name === 'eligible')?.type, 'Boolean');
  assert.equal(readmodel.eligibility, undefined);
});

test('reports duplicate projection eligibility profiles', () => {
  const model = parseMedol(`
    context TrainingSelection {
      slice SelectTrainingDataset {
        projection Dataset {
          status: String
        }
        projection SelectableDataset {
          eligible for TrainingSelection when {
            Dataset.status == "Approved"
          }
          eligible for TrainingSelection when {
            Dataset.status == "Ready"
          }
        }
      }
    }
  `);

  assert.match(
    model.diagnostics.join('\n'),
    /Projection SelectableDataset: duplicate eligibility profile TrainingSelection\./
  );
});

test('reports invalid projection eligibility declarations', () => {
  const emptyBlock = parseMedol(`
    context TrainingSelection {
      slice SelectTrainingDataset {
        projection SelectableDataset {
          eligible when {
          }
        }
      }
    }
  `);
  assert.match(
    emptyBlock.diagnostics.join('\n'),
    /Projection SelectableDataset eligibility: eligible when must declare at least one condition\./
  );

  const duplicateDefault = parseMedol(`
    context TrainingSelection {
      slice SelectTrainingDataset {
        projection Dataset {
          status: String
        }
        projection SelectableDataset {
          eligible when {
            Dataset.status == "Approved"
          }
          eligible when {
            Dataset.status == "Ready"
          }
        }
      }
    }
  `);
  assert.match(
    duplicateDefault.diagnostics.join('\n'),
    /Projection SelectableDataset: declares default eligible when more than once\./
  );

  const invalidEnum = parseMedol(`
    context TrainingSelection {
      enum DatasetStatus {
        Approved
      }
      slice SelectTrainingDataset {
        projection Dataset {
          status: DatasetStatus
        }
        projection SelectableDataset {
          eligible when {
            Dataset.status == Rejected
          }
        }
      }
    }
  `);
  assert.match(
    invalidEnum.diagnostics.join('\n'),
    /Projection SelectableDataset eligibility: value Rejected is not a member of enum DatasetStatus\./
  );

  const typeMismatch = parseMedol(`
    context TrainingSelection {
      slice SelectTrainingDataset {
        projection Dataset {
          status: String
        }
        projection SelectableDataset {
          eligible when {
            Dataset.status > 3
          }
        }
      }
    }
  `);
  assert.match(
    typeMismatch.diagnostics.join('\n'),
    /Projection SelectableDataset eligibility: cannot compare Dataset\.status \(String\) > 3 \(Decimal\)\./
  );
});

test('reports unknown fields in projection eligibility conditions', () => {
  const model = parseMedol(`
    context TrainingSelection {
      enum DatasetStatus {
        Draft
        Approved
      }
      slice SelectTrainingDataset {
        projection Dataset {
          datasetId: UUID id
          status: DatasetStatus
        }
        projection SelectableDataset[] {
          datasetId: UUID id
          eligible when {
            Dataset.unknownField == Approved
          }
        }
      }
    }
  `);

  assert.match(
    model.diagnostics.join('\n'),
    /Unknown field 'Dataset\.unknownField' in eligibility condition for projection SelectableDataset\./
  );
});

test('parses file field attribute and preserves it for code generation', () => {
  const model = parseMedol(`
    context ModelRepository {
      slice RegisterModelArtifact {
        command RegisterModelArtifact {
          sourceLocation: String? file
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const field = model.contexts[0].slices[0].elements[0].fields.find((item) => item.name === 'sourceLocation');
  assert(field);
  assert(field.attributes.includes('file'));

  const codegen = modelToCodegenModel(model);
  const codegenField = codegen.slices[0].commands[0].fields.find((item) => item.name === 'sourceLocation');
  assert.equal(codegenField?.file, true);

  const roundTripDsl = configToDsl({
    context: 'ModelRepository',
    slices: [{
      title: 'RegisterModelArtifact',
      commands: [{
        title: 'RegisterModelArtifact',
        fields: [{
          name: 'sourceLocation',
          type: 'String',
          cardinality: 'Single',
          optional: true,
          file: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /sourceLocation: String\? file/);
});

test('parses uploadFile field attribute and preserves it for code generation', () => {
  const model = parseMedol(`
    context FileUpload {
      slice StageFileUpload {
        command StageFileUpload {
          uploadedFile: String uploadFile
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const field = model.contexts[0].slices[0].elements[0].fields.find((item) => item.name === 'uploadedFile');
  assert(field);
  assert(field.attributes.includes('uploadFile'));

  const codegen = modelToCodegenModel(model);
  const codegenField = codegen.slices[0].commands[0].fields.find((item) => item.name === 'uploadedFile');
  assert.equal(codegenField?.uploadFile, true);

  const roundTripDsl = configToDsl({
    context: 'FileUpload',
    slices: [{
      title: 'StageFileUpload',
      commands: [{
        title: 'StageFileUpload',
        fields: [{
          name: 'uploadedFile',
          type: 'String',
          cardinality: 'Single',
          optional: false,
          uploadFile: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /uploadedFile: String uploadFile/);
});

test('parses portOutput field attribute and preserves it for code generation', () => {
  const model = parseMedol(`
    context RuntimeAgentOperations {
      slice StartRoundExecution {
        port
        event RoundExecutionStarted {
          runtimeEngineJobId: String portOutput
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const field = model.contexts[0].slices[0].elements[0].fields.find((item) => item.name === 'runtimeEngineJobId');
  assert(field);
  assert(field.attributes.includes('portOutput'));

  const codegen = modelToCodegenModel(model);
  const codegenField = codegen.slices[0].events[0].fields.find((item) => item.name === 'runtimeEngineJobId');
  assert.equal(codegenField?.portOutput, true);

  const roundTripDsl = configToDsl({
    context: 'RuntimeAgentOperations',
    slices: [{
      title: 'StartRoundExecution',
      events: [{
        title: 'RoundExecutionStarted',
        fields: [{
          name: 'runtimeEngineJobId',
          type: 'String',
          cardinality: 'Single',
          optional: false,
          portOutput: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /runtimeEngineJobId: String portOutput/);
});

test('parses command result fields separately from command input fields', () => {
  const model = parseMedol(`
    context IdentityAccessManagement {
      slice GenerateUserAccountLoginPassword {
        port
        command GenerateUserAccountLoginPassword {
          userAccountId: UUID id technical
          passwordResetRequired: Boolean

          result {
            temporaryPassword: String technical
          }
        }
        event UserAccountLoginPasswordGenerated {
          userAccountId: UUID id technical
          passwordHash: String portOutput technical
          passwordResetRequired: Boolean
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const command = model.contexts[0].slices[0].elements.find((item) => item.kind === 'command');
  assert(command);
  assert.deepEqual(command.fields.map((field) => field.name), ['userAccountId', 'passwordResetRequired']);
  assert.deepEqual(command.resultFields?.map((field) => field.name), ['temporaryPassword']);

  const codegen = modelToCodegenModel(model);
  assert.deepEqual(codegen.slices[0].commands[0].fields.map((field) => field.name), ['userAccountId', 'passwordResetRequired']);
  assert.deepEqual(codegen.slices[0].commands[0].resultFields?.map((field) => field.name), ['temporaryPassword']);

  const roundTripDsl = configToDsl({
    context: 'IdentityAccessManagement',
    slices: [{
      title: 'GenerateUserAccountLoginPassword',
      port: true,
      commands: [{
        title: 'GenerateUserAccountLoginPassword',
        fields: [{
          name: 'userAccountId',
          type: 'UUID',
          cardinality: 'Single',
          optional: false,
          idAttribute: true,
          technicalAttribute: true
        }],
        resultFields: [{
          name: 'temporaryPassword',
          type: 'String',
          cardinality: 'Single',
          optional: false,
          technicalAttribute: true
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /command GenerateUserAccountLoginPassword \{/);
  assert.match(roundTripDsl, /result \{\n\s+temporaryPassword: String technical\n\s+\}/);
});

test('parses slice port marker and preserves it for code generation', () => {
  const model = parseMedol(`
    context Runtime {
      slice VerifyRuntimeInfrastructure {
        port
        command VerifyRuntimeInfrastructure {
          runtimeInfrastructureId: UUID id technical
          port: Int
        }
        event RuntimeInfrastructureVerified {
          runtimeInfrastructureId: UUID id technical
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const slice = model.contexts[0].slices[0];
  assert.equal(slice.port, true);
  const command = model.contexts[0].slices[0].elements.find((element) => element.kind === 'command');
  assert.equal(command?.fields.find((field) => field.name === 'port')?.type, 'Int');

  const codegen = modelToCodegenModel(model);
  assert.equal(codegen.slices[0].port, true);
  assert.equal(codegen.slices[0].commands[0].port, true);

  const roundTripDsl = configToDsl({
    context: 'Runtime',
    slices: [{
      title: 'VerifyRuntimeInfrastructure',
      port: true,
      commands: [{
        title: 'VerifyRuntimeInfrastructure',
        fields: []
      }]
    }]
  });
  assert.match(roundTripDsl, /slice VerifyRuntimeInfrastructure \{\n\s+port\n\s+command VerifyRuntimeInfrastructure \{/);
});

test('uses concept lifecycle states as qualified enum field types', () => {
  const model = parseMedol(`
    context Training {
      slice CreateTrainingJob {
        startsLifecycle
        command CreateTrainingJob {
          trainingJobId: UUID
        }
        event TrainingJobCreated {
          trainingJobId: UUID
        }
        state Draft
      }

      slice TrainingJobDashboard {
        readmodel TrainingJobDashboard[] {
          trainingJobId: UUID id
          currentStatus: TrainingJob.State
          subscribe TrainingJobCreated
        }
      }

      concept TrainingJob {
        state Draft
        state Running
        state Completed
        slice CreateTrainingJob
        slice TrainingJobDashboard
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  assert.deepEqual(codegen.concepts[0].states, ['Draft', 'Running', 'Completed']);
  const status = codegen.slices.find(slice => slice.name === 'TrainingJobDashboard')
    ?.readmodels[0].fields.find(field => field.name === 'currentStatus');
  assert.deepEqual(status?.typeRef, {
    kind: 'CONCEPT_STATE', context: codegen.concepts[0].context, name: 'TrainingJob', id: codegen.concepts[0].id
  });
  assert.equal(
    codegen.slices.find((slice) => slice.name === 'TrainingJobDashboard')
      ?.readmodels[0].fields.find((field) => field.name === 'currentStatus')?.type,
    'TrainingJob.State'
  );

  const roundTripDsl = configToDsl({
    context: 'Training',
    aggregates: [{
      name: 'TrainingJob',
      states: ['Draft', 'Running', 'Completed']
    }],
    slices: [{
      title: 'TrainingJobDashboard',
      aggregates: [{ name: 'TrainingJob' }],
      readmodels: [{
        title: 'TrainingJobDashboard',
        fields: [{
          name: 'currentStatus',
          type: 'TrainingJob.State'
        }]
      }]
    }]
  });
  assert.match(roundTripDsl, /currentStatus: TrainingJob\.State/);
  assert.doesNotMatch(roundTripDsl, /\baggregate\b/);
  assert.match(roundTripDsl, /concept TrainingJob/);
});

test('exports concept lifecycle states and qualified readmodel field types', () => {
  const model = parseMedol(`
    context Training {
      slice CreateTrainingJob {
        startsLifecycle
        command CreateTrainingJob {
          trainingJobId: UUID
        }
        event TrainingJobCreated {
          trainingJobId: UUID
        }
        state Draft
      }

      slice TrainingJobDashboard {
        readmodel TrainingJobDashboard[] {
          trainingJobId: UUID id
          state: TrainingJob.State
          subscribe TrainingJobCreated
        }
      }

      concept TrainingJob {
        state Draft
        state Running
        state Completed
        slice CreateTrainingJob
        slice TrainingJobDashboard
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  assert.deepEqual(codegen.concepts, [{
    id: codegen.concepts[0].id,
    name: 'TrainingJob',
    title: 'Training Job',
    context: 'Training',
    states: ['Draft', 'Running', 'Completed'],
    slices: [
      {
        id: codegen.slices[0].id,
        name: 'CreateTrainingJob',
        title: 'Create Training Job'
      },
      {
        id: codegen.slices[1].id,
        name: 'TrainingJobDashboard',
        title: 'Training Job Dashboard'
      }
    ]
  }]);
  assert.deepEqual(codegen.contexts[0].concepts[0], {
    id: codegen.concepts[0].id,
    name: 'TrainingJob',
    title: 'Training Job',
    states: ['Draft', 'Running', 'Completed']
  });
  assert.deepEqual(codegen.slices.map((slice) => slice.concepts), [
    ['TrainingJob'],
    ['TrainingJob']
  ]);
  assert.equal(
    codegen.slices[1].readmodels[0].fields.find((field) => field.name === 'state')?.type,
    'TrainingJob.State'
  );
});

test('retains every lifecycle reaction and deduplicates allowed source states', () => {
  const source = `
    context Equipment {
      slice Register {
        startsLifecycle
        command Register { id: UUID id }
        event Registered { id: UUID id }
        state Registered
      }
      slice Calibrate {
        reactsTo Registered
        reactsTo MaintenanceCompleted
        reactsTo Calibrated
        reactsTo CalibrationExtended
        reactsTo OtherReady
        command Calibrate { id: UUID id }
        event Calibrated { id: UUID id }
        state Available
      }
      slice FinishMaintenance {
        reactsTo Calibrated
        command FinishMaintenance { id: UUID id }
        event MaintenanceCompleted { id: UUID id }
        state AwaitingCalibration
      }
      slice ExtendCalibration {
        reactsTo Calibrated
        command ExtendCalibration { id: UUID id }
        event CalibrationExtended { id: UUID id }
        state Available
      }
      slice RegisterOther {
        startsLifecycle
        command RegisterOther { id: UUID id }
        event OtherReady { id: UUID id }
        state Ready
      }
      concept Other { state Ready slice RegisterOther }
      concept Instrument {
        state Registered
        state Available
        state AwaitingCalibration
        slice Register
        slice Calibrate
        slice FinishMaintenance
        slice ExtendCalibration
      }
    }
  `;
  const mixed = parseMedol(source);
  assert.deepEqual(mixed.diagnostics, []);
  const external = modelToCodegenModel(mixed).transitions.find(item => item.command?.name === 'Calibrate');
  assert.equal(external?.triggers?.length, 5);
  assert.equal(external?.from, undefined);
  assert.equal(external?.fromStates, undefined);
  assert.equal(mixed.edges.filter(edge => edge.label === 'reactsTo').length, 7);

  const parsed = parseMedol(source.replace('reactsTo OtherReady', ''));
  assert.deepEqual(parsed.diagnostics, []);
  const transition = modelToCodegenModel(parsed).transitions.find(item => item.command?.name === 'Calibrate');
  assert.deepEqual(transition?.fromStates, ['Registered', 'AwaitingCalibration', 'Available']);
  assert.equal(transition?.triggers?.length, 4);
  assert.equal(parsed.edges.filter(edge => edge.label === 'reactsTo').length, 6);
});

test('derives codegen transitions from lifecycle state changes and reactsTo', () => {
  const model = parseMedol(`
    context Federation {
      slice RegisterOrganization {
        startsLifecycle
        command RegisterOrganization {
          organizationId: UUID id generated technical
        }
        event OrganizationRegistered {
          organizationId: UUID id technical
        }
        state Registered
      }

      slice VerifyOrganizationIdentity {
        reactsTo OrganizationRegistered
        command VerifyOrganizationIdentity {
          organizationId: UUID id technical
        }
        event OrganizationIdentityVerified {
          organizationId: UUID id technical
        }
        state IdentityVerified
      }

      concept Organization {
        state Registered
        state IdentityVerified
        slice RegisterOrganization
        slice VerifyOrganizationIdentity
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);

  assert.deepEqual(
    codegen.transitions.map((transition) => ({
      owner: transition.owner.name,
      command: transition.command?.name,
      event: transition.event?.name,
      trigger: transition.trigger?.name,
      from: transition.from,
      to: transition.to,
      startsLifecycle: transition.startsLifecycle
    })),
    [
      {
        owner: 'Organization',
        command: 'RegisterOrganization',
        event: 'OrganizationRegistered',
        trigger: undefined,
        from: undefined,
        to: 'Registered',
        startsLifecycle: true
      },
      {
        owner: 'Organization',
        command: 'VerifyOrganizationIdentity',
        event: 'OrganizationIdentityVerified',
        trigger: 'OrganizationRegistered',
        from: 'Registered',
        to: 'IdentityVerified',
        startsLifecycle: false
      }
    ]
  );
});

test('blocks lifecycle guards that would require guessing a secondary event state', () => {
  const model = parseMedol(`
    context Runtime {
      slice StartRoundExecution {
        startsLifecycle
        command StartRoundExecution {
          roundExecutionId: UUID id generated technical
        }
        event RoundExecutionStarted {
          roundExecutionId: UUID id technical
        }
        event RoundExecutionStartFailed {
          roundExecutionId: UUID id technical
          failureReason: String
        }
        state Running
      }

      slice RetryRoundExecutionAfterStartFailure {
        reactsTo RoundExecutionStartFailed
        command RetryRoundExecutionAfterStartFailure {
          roundExecutionId: UUID id technical
        }
        event RoundExecutionStartRetryStarted {
          roundExecutionId: UUID id technical
        }
        event RoundExecutionStartRetryFailed {
          roundExecutionId: UUID id technical
          failureReason: String
        }
        state Retried
      }

      slice ReleaseRuntimeEngineJobAfterStartFailure {
        reactsTo RoundExecutionStartFailed
        command ReleaseRuntimeEngineJobAfterStartFailure {
          roundExecutionId: UUID id technical
        }
        event RuntimeEngineJobReleaseFailedOrSkippedAfterStartFailure {
          roundExecutionId: UUID id technical
        }
        state RuntimeEngineReleaseHandled
      }

      slice ReleaseRuntimeEngineJobAfterRetryFailure {
        reactsTo RoundExecutionStartRetryFailed
        command ReleaseRuntimeEngineJobAfterRetryFailure {
          roundExecutionId: UUID id technical
        }
        event RuntimeEngineJobReleaseFailedOrSkippedAfterRetry {
          roundExecutionId: UUID id technical
        }
        state RuntimeEngineReleaseHandled
      }

      concept RoundExecution {
        state Running
        state StartFailed
        state Retried
        state Failed
        state RuntimeEngineReleaseHandled
        slice StartRoundExecution
        slice RetryRoundExecutionAfterStartFailure
        slice ReleaseRuntimeEngineJobAfterStartFailure
        slice ReleaseRuntimeEngineJobAfterRetryFailure
      }
    }
  `);

  assert.equal(model.diagnostics.filter((message) => message.includes('event names are not state declarations')).length, 3);
  assert.throws(() => modelToCodegenModel(model), /no explicit state association/);
});

test('does not infer fromState from cross concept reactsTo events', () => {
  const model = parseMedol(`
    context Training {
      slice CreateTrainingJob {
        startsLifecycle
        command CreateTrainingJob {
          trainingJobId: UUID id generated technical
        }
        event TrainingJobCreated {
          trainingJobId: UUID id technical
        }
        state Draft
      }

      slice SubmitTrainingJob {
        reactsTo TrainingJobCreated
        command SubmitTrainingJob {
          trainingJobId: UUID id technical
        }
        event TrainingJobSubmitted {
          trainingJobId: UUID id technical
        }
        state Submitted
      }

      slice DefineTrainingRunConfiguration {
        startsLifecycle
        command DefineTrainingRunConfiguration {
          trainingRunConfigurationId: UUID id generated technical
        }
        event TrainingRunConfigurationDefined {
          trainingRunConfigurationId: UUID id technical
        }
        state Draft
      }

      slice LockTrainingRunConfiguration {
        reactsTo TrainingJobSubmitted
        command LockTrainingRunConfiguration {
          trainingRunConfigurationId: UUID id technical
        }
        event TrainingRunConfigurationLocked {
          trainingRunConfigurationId: UUID id technical
        }
        state Locked
      }

      concept TrainingJob {
        state Draft
        state Submitted
        slice CreateTrainingJob
        slice SubmitTrainingJob
      }

      concept TrainingRunConfiguration {
        state Draft
        state Locked
        slice DefineTrainingRunConfiguration
        slice LockTrainingRunConfiguration
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const lockTransition = codegen.transitions.find((transition) =>
    transition.owner.name === 'TrainingRunConfiguration' && transition.command?.name === 'LockTrainingRunConfiguration'
  );

  assert.equal(lockTransition?.trigger?.name, 'TrainingJobSubmitted');
  assert.equal(lockTransition?.from, undefined);
  assert.equal(lockTransition?.to, 'Locked');
});

test('rejects unknown lifecycle state owners and owners without states', () => {
  const model = parseMedol(`
    context Training {
      slice Dashboard {
        readmodel Dashboard {
          emptyStatus: EmptyJob.State
          missingStatus: MissingJob.State
        }
      }
      concept EmptyJob {
        slice Dashboard
      }
    }
  `);

  assert(model.diagnostics.some((message) => message.includes('unknown type EmptyJob.State')));
  assert(model.diagnostics.some((message) => message.includes('unknown type MissingJob.State')));
});

test('validates enum examples and structured value fields', () => {
  const model = parseMedol(`
    context Orders {
      enum Empty {}
      enum OrderStatus { Draft Submitted }
      value Address {
        city: MissingType
        city: String
      }
      value Recursive {
        child: Recursive
        id: UUID id
      }
      slice SubmitOrder {
        command SubmitOrder {
          status: OrderStatus
        }
        specification "Status" {
          when SubmitOrder {
            status = "Unknown"
          }
          then reject "Invalid status"
        }
      }
    }
  `);

  assert(model.diagnostics.some((message) => message.includes('enum Empty must declare at least one value')));
  assert(model.diagnostics.some((message) => message.includes('duplicate field city')));
  assert(model.diagnostics.some((message) => message.includes('unknown type MissingType')));
  assert(model.diagnostics.some((message) => message.includes('cyclic structured value Recursive -> Recursive')));
  assert(model.diagnostics.some((message) => message.includes('cannot declare identity or generated attributes')));
  assert(model.diagnostics.some((message) => message.includes('is not a member of enum OrderStatus')));
});

test('loads imports, merges context fragments, and keeps qualified IDs stable', () => {
  const files = new Map<string, string>([
    ['/workspace/types.medol', `
      domain Commerce {
        context Orders {
          enum OrderStatus { Draft Submitted }
          value Address {
            city: String
          }
        }
      }
    `],
    ['/workspace/main.medol', `
      import "./types.medol"
      domain Commerce {
        context Orders {
          slice SubmitOrder {
            command SubmitOrder {
              status: OrderStatus
              address: Address
            }
          }
          concept Order {
            slice SubmitOrder
          }
        }
      }
    `]
  ]);
  const fileSystem: MedolProjectFileSystem = {
    readFile: (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error('not found');
      return text;
    },
    resolveImport: (_importer, imported) => `/workspace/${imported.replace('./', '')}`
  };

  const model = parseMedolFile('/workspace/main.medol', fileSystem);
  assert.deepEqual(model.diagnostics, []);
  assert.equal(model.contexts.length, 1);
  assert.deepEqual(model.contexts[0].valueTypes.map((type) => type.name), ['OrderStatus', 'Address']);

  const first = modelToCodegenModel(model);
  const second = modelToCodegenModel(parseMedolFile('/workspace/main.medol', fileSystem));
  const inline = modelToCodegenModel(parseMedol(`
    domain Commerce {
      context Orders {
        enum OrderStatus { Draft Submitted }
        value Address {
          city: String
        }
        slice SubmitOrder {
          command SubmitOrder {
            status: OrderStatus
            address: Address
          }
        }
        concept Order {
          slice SubmitOrder
        }
      }
    }
  `));
  assert.equal(first.concepts[0].id, second.concepts[0].id);
  assert.equal(first.slices[0].id, second.slices[0].id);
  assert.equal(first.valueTypes[0].id, second.valueTypes[0].id);
  assert.equal(first.concepts[0].id, inline.concepts[0].id);
  assert.equal(first.slices[0].id, inline.slices[0].id);
  assert.equal(first.valueTypes[0].id, inline.valueTypes[0].id);
});

test('loads built-in identity access management imports into the selected deployment', () => {
  const model = parseMedol(`
    import identity-access-management as Iam deploy Support

    domain Demo {
      context Support {
        slice KeepAlive {
          command KeepAlive {
            keepAliveId: UUID id generated technical
          }
        }
      }

      deployment Support {
        includes Support
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  assert.equal(codegen.domain, 'Demo');
  assert(codegen.contexts.some((context) => context.name === 'IdentityAccessManagement'));
  assert.deepEqual(
    codegen.deployments?.find((deployment) => deployment.name === 'Support')?.contexts.map((context) => context.name),
    ['Support', 'IdentityAccessManagement']
  );
});

test('loads one built-in identity access management context into multiple deployments', () => {
  const model = parseMedolFile('/workspace/main.medol', {
    readFile: () => `
      import identity-access-management as PlatformIam deploy Support
      import identity-access-management as ParticipantIam deploy RuntimeAgent

      domain Demo {
        context Support {
          slice KeepAlive {
            command KeepAlive {
              keepAliveId: UUID id generated technical
            }
          }
        }

        context RuntimeAgent {
          slice PingRuntime {
            command PingRuntime {
              pingRuntimeId: UUID id generated technical
            }
          }
        }

        deployment Support {
          includes Support
        }

        deployment RuntimeAgent {
          includes RuntimeAgent
        }
      }
    `,
    resolveImport: () => ''
  });

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  assert.equal(
    codegen.contexts.filter((context) => context.name === 'IdentityAccessManagement').length,
    1
  );
  assert.deepEqual(
    codegen.deployments?.find((deployment) => deployment.name === 'Support')?.contexts.map((context) => context.name),
    ['Support', 'IdentityAccessManagement']
  );
  assert.deepEqual(
    codegen.deployments?.find((deployment) => deployment.name === 'RuntimeAgent')?.contexts.map((context) => context.name),
    ['RuntimeAgent', 'IdentityAccessManagement']
  );
});

test('deduplicates repeated built-in identity access management sources in merged models', () => {
  const supportIam = resolveBuiltinMedolImport({
    module: 'identity-access-management',
    alias: 'PlatformIam',
    deployment: 'Support'
  });
  const runtimeIam = resolveBuiltinMedolImport({
    module: 'identity-access-management',
    alias: 'ParticipantIam',
    deployment: 'RuntimeAgent'
  });
  assert(supportIam);
  assert(runtimeIam);

  const model = parseMedolSources([
    supportIam,
    runtimeIam,
    {
      sourceName: '/workspace/main.medol',
      text: `
        domain Demo {
          deployment Support {
            includes Support
          }

          deployment RuntimeAgent {
            includes RuntimeAgent
          }
        }
      `
    }
  ]);

  assert.deepEqual(model.diagnostics, []);
  const iam = model.contexts.find((context) => context.name === 'IdentityAccessManagement');
  assert(iam);
  assert.equal(iam.concepts.filter((concept) => concept.name === 'UserAccount').length, 1);
  assert.equal(iam.slices.filter((slice) => slice.name === 'RegisterUserAccount').length, 1);
  assert.deepEqual(
    model.deployments.find((deployment) => deployment.name === 'Support')?.contexts,
    ['Support', 'IdentityAccessManagement']
  );
  assert.deepEqual(
    model.deployments.find((deployment) => deployment.name === 'RuntimeAgent')?.contexts,
    ['RuntimeAgent', 'IdentityAccessManagement']
  );
});

test('exports frontend applications independently from backend deployments', () => {
  const model = parseMedol(`
    domain Demo {
      context Orders {
        slice OrderCatalogs {
          readmodel OrderCatalog[] {
            orderId: UUID id
          }
        }
      }

      context RuntimeAgentOperations {
        slice DatasetAccessCatalogs {
          readmodel DatasetAccessCatalog[] {
            datasetAccessId: UUID id
          }
        }
      }

      deployment BackOfficeBackend {
        includes Orders
        includes RuntimeAgentOperations
      }

      frontend ParticipantConsole {
        includes RuntimeAgentOperations from BackOfficeBackend
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  assert.deepEqual(
    codegen.frontendApplications?.map((application) => ({
      name: application.name,
      contexts: application.contexts.map((context) => ({
        name: context.name,
        backend: context.backend
      }))
    })),
    [{
      name: 'ParticipantConsole',
      contexts: [{
        name: 'RuntimeAgentOperations',
        backend: 'BackOfficeBackend'
      }]
    }]
  );
  assert.deepEqual(
    codegen.deployments?.find((deployment) => deployment.name === 'BackOfficeBackend')?.contexts.map((context) => context.name),
    ['Orders', 'RuntimeAgentOperations']
  );
});

test('parses capability extensions and attaches providers to read models', () => {
  const model = parseMedol(`
    context Catalogs {
      extend DictionaryMaintenance {
        actors DictionaryAdministrator

        provider dictionaryValues from OptionCatalog {
          code dictionaryCode
          value valueCode
          label displayName
          active active
          state state
          order displayOrder
        }
      }

      slice OptionCatalogs {
        readmodel OptionCatalog[] {
          optionId: UUID id
          dictionaryCode: String
          valueCode: String
          displayName: String
          active: Boolean
          state: String
          displayOrder: Int?
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert.deepEqual(model.capabilityExtensions.map((extension) => ({
    target: extension.target,
    context: extension.context,
    actors: extension.actors,
    providers: extension.providers.map((provider) => ({
      kind: provider.kind,
      source: provider.source,
      mappings: provider.mappings
    }))
  })), [{
    target: 'DictionaryMaintenance',
    context: 'Catalogs',
    actors: ['DictionaryAdministrator'],
    providers: [{
      kind: 'dictionaryValues',
      source: 'OptionCatalog',
      mappings: {
        code: 'dictionaryCode',
        value: 'valueCode',
        label: 'displayName',
        active: 'active',
        state: 'state',
        order: 'displayOrder'
      }
    }]
  }]);

  const codegen = modelToCodegenModel(model);
  const readModel = codegen.slices.flatMap((slice) => slice.readmodels).find((item) => item.name === 'OptionCatalog');
  assert.deepEqual(readModel?.capabilityProviders, [{
    capability: 'DictionaryMaintenance',
    kind: 'dictionaryValues',
    source: 'OptionCatalog',
    mappings: {
      code: 'dictionaryCode',
      value: 'valueCode',
      label: 'displayName',
      active: 'active',
      state: 'state',
      order: 'displayOrder'
    }
  }]);
});

test('loads built-in dictionary maintenance import and provider metadata', () => {
  const model = parseMedol(`
    import dictionary-maintenance as PlatformDictionary deploy Support

    context Support {
      note "Application support context"
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert(model.contexts.some((context) => context.name === 'DictionaryMaintenance'));
  assert.deepEqual(
    model.deployments.find((deployment) => deployment.name === 'Support')?.contexts,
    ['DictionaryMaintenance']
  );

  const codegen = modelToCodegenModel(model);
  const dictionaryValueCatalog = codegen.slices
    .flatMap((slice) => slice.readmodels)
    .find((readModel) => readModel.name === 'DictionaryValueCatalog');
  assert.equal(dictionaryValueCatalog?.capabilityProviders?.[0]?.kind, 'dictionaryValues');
});

test('loads built-in file upload import into support deployment', () => {
  const model = parseMedol(`
    import file-upload as PlatformFileUpload deploy Support

    context Catalogs {
      note "Application catalog context"
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  assert(model.contexts.some((context) => context.name === 'FileUpload'));
  assert.deepEqual(
    model.deployments.find((deployment) => deployment.name === 'Support')?.contexts,
    ['FileUpload']
  );

  const codegen = modelToCodegenModel(model);
  const uploadCommand = codegen.slices
    .flatMap((slice) => slice.commands)
    .find((command) => command.name === 'UploadFile');
  assert.equal(uploadCommand?.fields.find((field) => field.name === 'uploadedFile')?.uploadFile, true);
});

test('built-in support catalogs are exportable', () => {
  const model = parseMedol(`
    import identity-access-management as PlatformIam deploy Support
    import dictionary-maintenance as PlatformDictionary deploy Support
    import file-upload as PlatformFileUpload deploy Support

    context Support {
      note "Application support context"
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const readModels = codegen.slices.flatMap((slice) => slice.readmodels);
  const exportableCatalogs = [
    'UserAccountCatalog',
    'RoleCatalog',
    'PermissionCatalog',
    'UserRoleAssignmentCatalog',
    'RolePermissionGrantCatalog',
    'ServiceAccountApiTokenCatalog',
    'DictionaryCatalog',
    'DictionaryValueCatalog',
    'DictionaryValueTranslationCatalog',
    'UploadedFileCatalog'
  ];

  for (const catalog of exportableCatalogs) {
    assert.deepEqual(
      readModels.find((readModel) => readModel.name === catalog)?.exportable,
      {},
      `${catalog} should be exportable`
    );
  }
});

test('keeps scoped capability providers off read models with the same name in other contexts', () => {
  const model = parseMedol(`
    context PlatformCatalogs {
      extend DataExchange {
        provider export from SharedCatalog {
          id platformId
          name platformName
          format exportFormat
        }
      }

      slice PlatformSharedCatalogs {
        readmodel SharedCatalog[] {
          platformId: UUID id
          platformName: String
          exportFormat: String
        }
      }
    }

    context AgentCatalogs {
      slice AgentSharedCatalogs {
        readmodel SharedCatalog[] {
          agentId: UUID id
          agentName: String
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const readModels = codegen.slices.flatMap((slice) => slice.readmodels).filter((readModel) => readModel.name === 'SharedCatalog');
  const platformReadModel = readModels.find((readModel) => readModel.modelContext === 'PlatformCatalogs');
  const agentReadModel = readModels.find((readModel) => readModel.modelContext === 'AgentCatalogs');

  assert.deepEqual(platformReadModel?.capabilityProviders, [{
    capability: 'DataExchange',
    kind: 'export',
    source: 'SharedCatalog',
    mappings: {
      id: 'platformId',
      name: 'platformName',
      format: 'exportFormat'
    }
  }]);
  assert.equal(agentReadModel?.capabilityProviders, undefined);
});

test('parses exportable read models and carries data exchange capability aliases to codegen', () => {
  const model = parseMedol(`
    import data-exchange as PlatformDataExchange deploy Support

    context RuntimeGovernance {
      slice RuntimeNodeInventory {
        readmodel RuntimeNodeInventoryCatalog[] {
          exportable by PlatformDataExchange
          runtimeNodeInventoryId: UUID id
          runtimeName: String display
        }
      }

      slice RuntimeCapability {
        readmodel RuntimeCapabilityCatalog[] {
          exportable
          runtimeCapabilityId: UUID id
          capabilityName: String display
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const readModels = codegen.slices.flatMap((slice) => slice.readmodels);
  assert.deepEqual(
    readModels.find((readModel) => readModel.name === 'RuntimeNodeInventoryCatalog')?.exportable,
    { capability: 'PlatformDataExchange' }
  );
  assert.deepEqual(
    readModels.find((readModel) => readModel.name === 'RuntimeCapabilityCatalog')?.exportable,
    {}
  );
});

test('parses importable commands and carries data exchange capability aliases to codegen', () => {
  const model = parseMedol(`
    import data-exchange as PlatformDataExchange deploy Support

    context RuntimeGovernance {
      slice RuntimeNodeInventory {
        command ImportRuntimeNodeInventory {
          importable by PlatformDataExchange
          runtimeNodeInventoryId: UUID id
          runtimeName: String display
        }

        command ImportRuntimeCapability {
          importable
          runtimeCapabilityId: UUID id
          capabilityName: String display
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const commands = codegen.slices.flatMap((slice) => slice.commands);
  assert.deepEqual(
    commands.find((command) => command.name === 'ImportRuntimeNodeInventory')?.importable,
    { capability: 'PlatformDataExchange' }
  );
  assert.deepEqual(
    commands.find((command) => command.name === 'ImportRuntimeCapability')?.importable,
    {}
  );

  const roundTripDsl = configToDsl(codegenModelToConfig(codegen));
  assert.match(roundTripDsl, /importable by PlatformDataExchange/);
  assert.match(roundTripDsl, /importable\s+runtimeCapabilityId: UUID id/s);
});

test('built-in data exchange models completed export job downloads', () => {
  const model = parseMedol(`
    import data-exchange as PlatformDataExchange deploy Support

    context Support {
      note "Application support context"
    }
  `);

  assert.deepEqual(model.diagnostics, []);
  const codegen = modelToCodegenModel(model);
  const commands = codegen.slices.flatMap((slice) => slice.commands);
  const readModels = codegen.slices.flatMap((slice) => slice.readmodels);
  const downloadCommand = commands.find((command) => command.name === 'DownloadDataExportFile');
  const dataExportCatalog = readModels.find((readModel) => readModel.name === 'DataExportJobCatalog');

  assert.deepEqual(downloadCommand?.clientEffect, {
    type: 'download',
    options: {
      uriField: 'downloadUri',
      filenameField: 'fileName'
    }
  });
  assert.equal(dataExportCatalog?.fields.some((field) => field.name === 'downloadUri'), true);
  assert.deepEqual(dataExportCatalog?.eligibility?.[0], {
    profile: 'DownloadDataExportFile',
    operator: 'AND',
    conditions: [{
      left: 'DataExportJob.state',
      operator: '==',
      right: 'Completed'
    }]
  });
});

test('parses system notification imports and event notifiable markers', () => {
  const model = parseMedol(`
    import system-notification as PlatformNotification deploy Support

    context TrainingOperations {
      slice CompleteTrainingJob {
        event TrainingJobCompleted {
          notifiable by PlatformNotification
          trainingJobId: UUID id
          trainingJobObjective: String
        }
      }
    }
  `);

  assert.deepEqual(model.diagnostics, []);

  const codegen = modelToCodegenModel(model);
  assert(codegen.contexts.some((context) => context.name === 'SystemNotification'));
  assert(codegen.valueTypes.some((valueType) => valueType.name === 'NotificationSeverity'));
  const event = codegen.slices
    .flatMap((slice) => slice.events)
    .find((candidate) => candidate.name === 'TrainingJobCompleted');
  assert.deepEqual(event?.notifiable, { capability: 'PlatformNotification' });
});

test('reports circular imports and keeps same concept names distinct across contexts', () => {
  const files = new Map<string, string>([
    ['/workspace/a.medol', 'import "./b.medol"\ncontext Sales { concept Item {} }'],
    ['/workspace/b.medol', 'import "./a.medol"\ncontext Catalog { concept Item {} }']
  ]);
  const fileSystem: MedolProjectFileSystem = {
    readFile: (path) => files.get(path) ?? (() => { throw new Error('not found'); })(),
    resolveImport: (_importer, imported) => `/workspace/${imported.replace('./', '')}`
  };

  const model = parseMedolFile('/workspace/a.medol', fileSystem);
  assert(model.diagnostics.some((message) => message.includes('Circular import')));
  const codegen = modelToCodegenModel(model);
  assert.equal(new Set(codegen.concepts.map((concept) => concept.id)).size, 2);
});

test('qualified values and enums keep declaration scope through lineage and export', () => {
  const model = parseMedol(`
    context Source {
      type Amount = Int
      enum Status { Open Closed }
      value Detail { status: Status total: Amount }
      value Snapshot { nested: Detail }
    }
    context Consumer {
      enum Status { Local }
      value Detail { unrelated: Boolean }
      type Quantity = Source.Amount
      slice Copy {
        command Copy { snapshot: Source.Snapshot local: Status amount: Quantity }
        event Copied { status: Source.Status from Copy.snapshot.nested.status }
      }
    }
  `);
  assert.deepEqual(model.diagnostics, []);
  const exported = modelToCodegenModel(model);
  const source = (name: string) => exported.valueTypes.find(t => t.context === 'Source' && t.name === name)!;
  const copy = exported.slices[0];
  assert.equal(copy.commands[0].fields[0].type, 'Source.Snapshot');
  assert.deepEqual(copy.commands[0].fields[0].typeRef, {
    kind: 'VALUE_TYPE', context: 'Source', name: 'Snapshot', id: source('Snapshot').id
  });
  assert.equal(copy.commands[0].fields[1].typeRef?.context, 'Consumer');
  assert.equal(copy.events[0].fields[0].typeRef?.kind, 'ENUM');
  assert.equal(source('Detail').fields[0].typeRef?.id, source('Status').id);
  assert.equal(exported.valueTypes.find(t => t.name === 'Quantity')?.baseTypeRef?.id, source('Amount').id);
  assert.equal(source('Amount').baseTypeRef, undefined);
});

test('foreign types require explicit ownership and cross-context cycles are rejected', () => {
  const parsed = parseMedol(`
    context First {
      value Outer { nested: Second.Inner }
      type NumberOne = Second.NumberTwo
      enum Flag { OK }
    }
    context Second {
      type NumberTwo = First.NumberOne
      value Inner { outer: First.Outer }
      slice Check { command Check { local: Flag missing: Unknown.Flag } }
    }
  `);
  for (const error of ['unknown type Flag', 'unknown type Unknown.Flag', 'cyclic structured value', 'cyclic type definition']) {
    assert(parsed.diagnostics.some(message => message.includes(error)), parsed.diagnostics.join('\n'));
  }
});
