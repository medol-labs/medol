import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JourneyBody, JourneyCatalog, JourneyField } from '../../contracts/journeyAcceptance';
import { initialLookup, suggestedInputs, summarizeJourney } from './journeyAuthoring';

const identifier: JourneyField = { name: 'orderId', value: { type: 'UUID' }, required: true, filter: true, key: true };
const outputs = [{ step: 'opened', value: { fields: { orderId: { type: 'UUID' } } } }];
const catalog: JourneyCatalog = {
  commands: [{ id: 'open', label: 'Sales › Open Order', fields: [identifier] }],
  observations: [{ id: 'orders', label: 'Sales › Order Catalog', fields: [identifier] }]
};

test('preselects only unambiguous compatible inputs and complete business keys', () => {
  const scope = { parameters: {}, outputs };
  const binding = { output: { step: 'opened', path: ['orderId'] } };
  assert.deepEqual(suggestedInputs([identifier], scope), { orderId: binding });
  assert.deepEqual(initialLookup([identifier], scope), [{ field: 'orderId', value: binding }]);
  const ambiguous = { ...scope, parameters: { orderId: { type: 'UUID' as const } } };
  assert.deepEqual(suggestedInputs([identifier], ambiguous), {});
  assert.deepEqual(initialLookup([identifier], ambiguous), []);
  assert.deepEqual(initialLookup([identifier, { ...identifier, name: 'storeId' }], scope), []);
});

test('business summary explains nested checks, data sources and waits without raw step IDs', () => {
  const body: JourneyBody = {
    title: 'Order appears in every branch', intent: '', parameters: { branchCount: { type: 'Int' } },
    given: [{ id: 'setup-x', kind: 'prepare', flow: 'seed', inputs: { count: { parameter: 'branchCount' } } }],
    when: [{ id: 'open-x', kind: 'command', elementId: 'open', inputs: { orderId: { output: { step: 'setup-x', path: ['orderId'] } } } }],
    then: [{ id: 'foreach-x', kind: 'foreach', items: { output: { step: 'setup-x', path: ['branches'] } }, rows: [{
      id: 'observe-x', kind: 'observe', elementId: 'orders', match: [{ field: 'orderId', value: { output: { step: 'open-x', path: ['orderId'] } } }],
      count: { literal: 1 }, fields: { state: { literal: 'Opened' } }, timeoutMs: 30000, target: { item: ['slot'] }
    }] }]
  };
  const summary = summarizeJourney(body, catalog, [{ id: 'seed', title: 'Prepare branch orders', inputs: {}, outputs: {} }]);
  assert.deepEqual(summary.given[0].lines, ['Count uses the Branch Count parameter']);
  assert.match(summary.when[0].lines[0], /Order Id from Given 1 \(Prepare branch orders\)/);
  assert.deepEqual(summary.then[0].children?.[0].lines, [
    'Find records where Order Id equals Order Id from When 1 (Open Order)',
    'Expect exactly 1 matching record',
    'State must equal “Opened”',
    'Check the participant selected by Slot of the current member',
    'Allow up to 30 seconds for the result'
  ]);
});
