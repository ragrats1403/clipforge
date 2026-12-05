// Operator-only acceptance evidence. Never include requests, keys or error messages.
const code = value => typeof value === 'string' && /^[A-Z0-9_]{1,64}$/.test(value) ? value : null;

export async function ingestionCheckpoint(db, jobId) {
  if (!jobId) return { available: false };
  try {
    const job = await db.processingJob.findUnique({ where: { id: jobId }, select: {
      status: true, lastErrorCode: true,
      stages: { select: { key: true, status: true, errorCode: true } },
      videoAsset: { select: { status: true, metadata: { select: { width: true, height: true, durationMs: true } } } },
    } });
    if (!job) return { available: false };
    return { available: true, status: code(job.status), errorCode: code(job.lastErrorCode),
      assetStatus: code(job.videoAsset?.status),
      metadataPresent: Boolean(job.videoAsset?.metadata?.length),
      metadata: (job.videoAsset?.metadata ?? []).map(value => ({ width: safeValue(value.width), height: safeValue(value.height), durationMs: safeValue(value.durationMs) })),
      stages: job.stages.map(stage => ({ key: code(stage.key), status: code(stage.status), errorCode: code(stage.errorCode) })) };
  } catch { return { available: false }; }
}

export function assertionReason(error) {
  return code(error?.message);
}

export function clientFailureDetails(error) {
  const types = { PrismaClientValidationError: 'PRISMA_VALIDATION',
    PrismaClientKnownRequestError: 'PRISMA_REQUEST', AssertionError: 'ASSERTION',
    MediaValidationError: 'MEDIA_VALIDATION' };
  const errorType = Object.hasOwn(types, error?.name) ? types[error.name] : 'OTHER';
  // Emit a fixed schema field only, never Prisma's request dump or raw message.
  const missingRequiredField = errorType === 'PRISMA_VALIDATION' &&
    /Argument `input` is missing/.test(error?.message ?? '') ? 'input' : null;
  return { errorType, missingRequiredField };
}

function safeValue(value) {
  if (typeof value === 'bigint') value = Number(value);
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'boolean' || value === null) return value;
  return ['SUCCEEDED', 'FAILED', 'RUNNING', 'QUEUED', 'CANCELLED'].includes(value) ? value : null;
}

export function assertionValues(error) {
  return { actual: safeValue(error?.actual), expected: safeValue(error?.expected) };
}

export function ingestionFailure(checkpoint) {
  if (!checkpoint.available || checkpoint.status === 'SUCCEEDED') return null;
  const failed = checkpoint.stages?.find(stage => stage.status === 'FAILED');
  const original = code(checkpoint.errorCode) ?? code(failed?.errorCode);
  return original ? Object.assign(new Error('INGESTION_STAGE_FAILED'), { code: original, stage: failed?.key ?? null }) : null;
}
