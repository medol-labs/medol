import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JourneyDraft } from '../contracts/journeyAcceptance';
import { buildJourneyCatalog, JourneyValidationError, validateJourneyDraft } from './journeyModelValidation';
import { journeyReviewer } from './journeyReviewer';

const catalog = buildJourneyCatalog(`context Sales {
  concept Order {
    slice EnterOrder
    slice ConfirmOrder
    slice Catalog
  }
  slice EnterOrder {
    startsLifecycle
    tags { orderCode }
    command EnterOrder { orderId: UUID id orderCode: String }
    event OrderEntered { orderId: UUID orderCode: String }
  }
  slice ConfirmOrder {
    command ConfirmOrder { orderId: UUID id }
    event OrderConfirmed { orderId: UUID }
  }
  slice Catalog {
    projection OrderCatalog { orderId: UUID id subscribe OrderConfirmed }
  }
}`);
const confirmOrder = catalog.commands.find(command => command.label.endsWith('Confirm Order'))!;
const orderCatalog = catalog.observations[0];
const orderId = '00000000-0000-0000-0000-000000000001';

function fixture(): JourneyDraft {
  return {
    id: 'confirm-order', revision: 0, versionId: 'snapshot',
    preparation: { schemaVersion: 1, flows: [{ id: 'seed', title: 'Seed order', inputs: {
      quantity: { type: 'Int', minimum: 1, maximum: 10 }
    }, outputs: {} }] },
    body: {
      title: 'Confirmed order is visible', intent: '', parameters: {},
      given: [{ id: 'prepare-order', kind: 'prepare', flow: 'seed', inputs: { quantity: { literal: 1 } } }],
      when: [{ id: 'confirm', kind: 'command', elementId: confirmOrder.id,
        inputs: { orderId: { literal: orderId }, orderCode: { literal: 'A1' } } }],
      then: [{ id: 'read', kind: 'observe', elementId: orderCatalog.id,
        match: [{ field: 'orderId', value: { literal: orderId } }], count: { literal: 1 } }]
    }
  };
}

test('lifecycle selection fields are available and required on subsequent commands', () => {
  assert.deepEqual(confirmOrder.fields.map(field => [field.name, field.required]), [['orderId', true], ['orderCode', true]]);
  const draft = fixture();
  validateJourneyDraft(draft, catalog);
  delete draft.body.when[0].inputs.orderCode;
  assert.throws(() => validateJourneyDraft(draft, catalog),
    (error: JourneyValidationError) => error.rowId === 'confirm' && /orderCode/.test(error.message));
});

test('a Then comparison of constants cannot serve as business evidence', () => {
  const draft = fixture();
  draft.body.then = [{ id: 'constant', kind: 'compare', left: { literal: 'ok' }, right: { literal: 'ok' }, operator: 'equals', nonNull: true }];
  assert.throws(() => validateJourneyDraft(draft, catalog),
    (error: JourneyValidationError) => error.rowId === 'constant' && /step output/.test(error.message));
});

test('preparation and record counts enforce literal and parameter bounds before approval', () => {
  const draft = fixture();
  const given = draft.body.given[0];
  const then = draft.body.then[0];
  assert.ok(given.kind === 'prepare' && then.kind === 'observe');
  given.inputs.quantity = { literal: 0 };
  assert.throws(() => validateJourneyDraft(draft, catalog), /within 1 to 10/);
  given.inputs.quantity = { parameter: 'quantity' };
  draft.body.parameters.quantity = { type: 'Int', minimum: 1, maximum: 11 };
  assert.throws(() => validateJourneyDraft(draft, catalog), /bounds of parameter quantity/);
  draft.body.parameters.quantity.maximum = 10;
  then.count = { parameter: 'expected' };
  draft.body.parameters.expected = { type: 'Int', minimum: -1 };
  assert.throws(() => validateJourneyDraft(draft, catalog), /bounds of parameter expected/);
  draft.body.parameters.expected.minimum = 0;
  validateJourneyDraft(draft, catalog);
});

test('shared review requires authenticated proxy context and a workspace reviewer grant', () => {
  const secret = 'a'.repeat(32);
  const env = { MEDOL_JOURNEY_REVIEW_MODE: 'proxy', MEDOL_JOURNEY_PROXY_SECRET: secret,
    MEDOL_JOURNEY_REVIEWERS: JSON.stringify({ orders: ['reviewer-1'] }) };
  const request = (subject: string, auth?: string) => new Request('http://localhost', {
    headers: { 'x-medol-review-subject': subject, ...(auth && { 'x-medol-review-proxy-secret': auth }) }
  });
  assert.equal(journeyReviewer(request('reviewer-1'), 'orders', env), undefined);
  assert.equal(journeyReviewer(request('reviewer-1', 'b'.repeat(32)), 'orders', env), undefined);
  assert.equal(journeyReviewer(request('author-1', secret), 'orders', env), undefined);
  assert.equal(journeyReviewer(request('reviewer-1', secret), 'shipping', env), undefined);
  assert.equal(journeyReviewer(request('reviewer-1', secret), 'orders', env), 'reviewer-1');
  assert.equal(journeyReviewer(request('forged'), 'orders', {}), 'Local workspace');
});
