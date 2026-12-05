import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestionCheckpoint, assertionReason, assertionValues, ingestionFailure, clientFailureDetails } from './acceptance-diagnostics.mjs';

test('client failure retains only a fixed error class and required schema field', () => {
  assert.deepEqual(clientFailureDetails({ name: 'PrismaClientValidationError', message: 'private request dump\nArgument `input` is missing.' }),
    { errorType: 'PRISMA_VALIDATION', missingRequiredField: 'input' });
  assert.deepEqual(clientFailureDetails({ name: 'private-token', message: 'private data' }),
    { errorType: 'OTHER', missingRequiredField: null });
  assert.deepEqual(clientFailureDetails({ name: 'Error', message: 'Argument `input` is missing.' }),
    { errorType: 'OTHER', missingRequiredField: null });
});

test('failed ingestion retains durable stage codes without private data', async () => {
  const db = { processingJob: { findUnique: async query => {
    assert.deepEqual(query.where, { id: 'owned-job' });
    assert.equal(query.select.input, undefined);
    return { status: 'FAILED', lastErrorCode: 'MEDIA_ISOLATION_UNAVAILABLE', secret: 'must-not-leak',
      videoAsset: { status: 'REJECTED', metadata: [] },
      stages: [{ key: 'INSPECT_MEDIA', status: 'FAILED', errorCode: 'MEDIA_ISOLATION_UNAVAILABLE' }] };
  } } };
  const receipt = await ingestionCheckpoint(db, 'owned-job');
  assert.equal(receipt.errorCode, 'MEDIA_ISOLATION_UNAVAILABLE');
  assert.equal(receipt.stages[0].key, 'INSPECT_MEDIA');
  assert.equal(receipt.metadataPresent, false);
  assert(!JSON.stringify(receipt).includes('must-not-leak'));
});

test('checkpoint failure never hides the original failure or emits database errors', async () => {
  const db = { processingJob: { findUnique: async () => { throw new Error('DATABASE_PRIVATE_DETAIL'); } } };
  assert.deepEqual(await ingestionCheckpoint(db, 'owned-job'), { available: false });
  assert.equal(assertionReason({ message: 'WORKER_METADATA_NOT_VALIDATED' }), 'WORKER_METADATA_NOT_VALIDATED');
  assert.equal(assertionReason({ message: 'private token=value' }), null);
});

test('assertion evidence preserves bounded expected/actual values and geometry', async () => {
  assert.deepEqual(assertionValues({ actual: 'FAILED', expected: 'SUCCEEDED' }), { actual: 'FAILED', expected: 'SUCCEEDED' });
  assert.deepEqual(assertionValues({ actual: 'private-url', expected: { token: 'private' } }), { actual: null, expected: null });
  const db = { processingJob: { findUnique: async () => ({ status: 'FAILED', stages: [], videoAsset: {
    status: 'INSPECTING', metadata: [{ width: 64, height: 64, durationMs: 2000n }] } }) } };
  assert.deepEqual((await ingestionCheckpoint(db, 'owned-job')).metadata, [{ width: 64, height: 64, durationMs: 2000 }]);
});

test('original ingestion stage failure precedes downstream metadata assertions', () => {
  const failure = ingestionFailure({ available: true, status: 'FAILED', errorCode: 'MEDIA_ISOLATION_UNAVAILABLE', stages: [
    { key: 'INSPECT_MEDIA', status: 'FAILED', errorCode: 'MEDIA_ISOLATION_UNAVAILABLE' }] });
  assert.equal(failure.code, 'MEDIA_ISOLATION_UNAVAILABLE');
  assert.equal(failure.stage, 'INSPECT_MEDIA');
  assert.equal(failure.message, 'INGESTION_STAGE_FAILED');
  assert.equal(ingestionFailure({ available: true, status: 'SUCCEEDED' }), null);
});
