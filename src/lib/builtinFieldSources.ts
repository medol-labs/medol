import type { EmContext, EmElement, EmField, EmModel } from './model';
import type { LineageField } from './fieldLineage';

// Contracts for values supplied outside the MEDOL command/event graph. Keep the
// field lists closed so a newly added technical field still needs a supplier.
type Supplier = Pick<LineageField, 'origin' | 'reason'>;
const contracts = new Map<string, Supplier>();
function provide(context: string, kind: EmElement['kind'], elements: string, fields: string,
  origin: Supplier['origin'], reason: string) {
  for (const element of elements.split(' ')) for (const field of fields.split(' ')) {
    contracts.set([context, kind, element, field].join('.'), { origin, reason });
  }
}

const iam = 'IdentityAccessManagement';
provide(iam, 'command', 'RegisterUserAccount', 'providerSubject userSource passwordHash', 'input',
  'Optional identity-provider and credential inputs supplied by the registration adapter.');
provide(iam, 'event', 'UserAccountProfileUpdated', 'userAccountId displayName contactEmail', 'port',
  'Account maintenance handler applies the authenticated profile update.');
provide(iam, 'event', 'UserAccountPasswordChanged', 'userAccountId passwordHash passwordResetRequired', 'port',
  'Account maintenance handler applies the password change and reset policy.');
provide(iam, 'readmodel', 'UserAccountCatalog', 'active', 'derived', 'Projected from account activation and deactivation transitions.');
provide('FileUpload', 'command', 'UploadFile', 'originalFileName contentType sizeBytes fileLocation checksum', 'input',
  'Multipart upload metadata and storage adapter receipt.');
provide('FileUpload', 'command', 'UploadFile', 'expiresAt', 'input', 'Upload retention policy deadline.');
provide('FileUpload', 'command', 'ExpireFile', 'expirationReason', 'generated', 'Retention scheduler supplies the elapsed-window reason.');

provide('SystemNotification', 'command', 'MarkAllSystemNotificationsRead', 'recipientUserId', 'input', 'Authenticated recipient identity.');
provide('SystemNotification', 'readmodel', 'SystemNotificationSummary',
  'recipientUserId unreadCount latestNotificationId latestSeverity latestPublishedAt messageKey fallbackTitle toastPolicy hasUnreadError',
  'derived', 'Per-recipient summary of published notifications and individual and bulk read acknowledgements.');

for (const operation of ['Import', 'Export']) {
  const reason = 'DataExchange.' + operation.toLowerCase() + ' worker outcome.';
  provide('DataExchange', 'command', 'FailData' + operation, 'errorMessage status', 'port', reason);
  provide('DataExchange', 'command', 'CompleteData' + operation, operation === 'Import'
    ? 'successRows failedRows failureIndexPath status' : 'filePath downloadUri rowCount status', 'port', reason);
}
provide('DataExchange', 'command', 'MarkDataImportProcessing', 'totalRows', 'port', 'Import worker input row count.');

const snapshot = 'Assistant runtime definition snapshot at the committed revision.';
provide('AgentAssistance', 'event', 'AssistantDefinitionSynced', 'assistantId', 'port', snapshot);
provide('AgentAssistance', 'event',
  'AssistantDefinitionSynced AssistantEnabled AssistantDisabled AssistantCapabilityGranted AssistantCapabilityRevoked',
  'assistantName enabled grantedCapabilities revision', 'port', snapshot);
provide('AgentAssistance', 'event', 'AssistantCapabilitySynced', 'capabilityId capability analysisFields available revision',
  'port', 'Assistant runtime capability registry snapshot.');

export function builtinFieldSource(model: EmModel, context: EmContext, element: EmElement, field: EmField,
  section: LineageField['section']): Supplier | undefined {
  if (section !== 'field' || !model.capabilityImports?.some(i => i.name === context.name)) return;
  return contracts.get([context.name, element.kind, element.name, field.name].join('.'));
}
