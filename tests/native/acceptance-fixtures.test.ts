import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrismaClient } from '../../packages/database/src/index.ts';
import { audioJobFixture } from './acceptance-fixtures.mjs';

const identity = { workspaceId: '11111111-1111-4111-8111-111111111111',
  assetId: '22222222-2222-4222-8222-222222222222', transcriptId: '33333333-3333-4333-8333-333333333333' };

test('corrected audio fixture clears real Prisma validation and reaches the unavailable loopback database', async () => {
  const data = audioJobFixture(identity);
  assert.deepEqual(data.input, {});
  assert.equal(data.videoAssetId, identity.assetId);
  const db = createPrismaClient('postgresql://fixture:fixture@127.0.0.1:9/native?connect_timeout=1');
  try {
    await assert.rejects(() => db.processingJob.create({ data } as never), error =>
      error instanceof Error && error.name === 'PrismaClientKnownRequestError' && (error as { code?: string }).code === 'P1001');
  } finally { await db.$disconnect(); }
});

test('real Prisma reproduces the old missing-input failure before connecting to a database', async () => {
  const db = createPrismaClient('postgresql://fixture:fixture@127.0.0.1:9/native?connect_timeout=1');
  try {
    const { input, ...old } = audioJobFixture(identity); void input;
    await assert.rejects(() => db.processingJob.create({ data: old } as never), error =>
      error instanceof Error && error.name === 'PrismaClientValidationError' && /Argument `input` is missing/.test(error.message));
  } finally { await db.$disconnect(); }
});
