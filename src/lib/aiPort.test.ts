import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMedol } from './dslParser';
import { modelToCodegenModel } from './codegenModel';

const source = `import ai-integration as BusinessAi deploy Support
context Documents {
  value ExtractionRequest { documentRef: String }
  slice Extract {
    port via BusinessAi "ExtractDocumentFields@v1" using extractionRequest
    command Extract { taskId: UUID id extractionRequest: ExtractionRequest }
    event Extracted { taskId: UUID id documentNumber: String portOutput }
    specification "Extraction completes" { when Extract then Extracted }
  }
}`;

test('explicit AI binding is exported without changing legacy port metadata', () => {
  const model = parseMedol(source);
  assert.deepEqual(model.diagnostics, []);
  const slice = modelToCodegenModel(model).slices.find(slice => slice.name === 'Extract')!;
  assert.deepEqual(slice.aiPort, { operation: 'ExtractDocumentFields@v1', input: 'extractionRequest', invocationId: 'taskId', completionEvent: 'Extracted' });
  assert.equal(slice.commands[0].port, true);
  const old = modelToCodegenModel(parseMedol(source.replace(/port via [^\n]+/, 'port'))).slices.find(slice => slice.name === 'Extract')!;
  assert.equal(old.commands[0].port, true);
  assert.equal(old.aiPort, undefined);
});

test('invalid import, operation, input and invocation identity are diagnosed before generation', () => {
  for (const [before, after, diagnostic] of [
    ['via BusinessAi', 'via Unknown', /ai-integration import/],
    ['ExtractDocumentFields@v1', 'ExtractDocumentFields', /Name@v1/],
    ['using extractionRequest', 'using missing', /required scalar command input/],
    ['then Extracted', 'then error "no result"', /local completion event/],
    ['extractionRequest: ExtractionRequest', 'extractionRequest: ExtractionRequest?', /required scalar command input/],
    ['taskId: UUID id extractionRequest', 'taskId: UUID extractionRequest', /invocation correlation/]
  ] as const) {
    const parsed = parseMedol(source.replace(before, after));
    assert.match(parsed.diagnostics.join('\n'), diagnostic);
    assert.throws(() => modelToCodegenModel(parsed), diagnostic);
  }
});
