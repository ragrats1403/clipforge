import { z } from 'zod';
import { MediaValidationError, parseFfprobeJson, type MediaProbe } from './index.js';

export const MEDIA_OPERATIONS_VERSION = 's2d-media-operations-v2';
export const MEDIA_OPERATION_CAPABILITIES = ['audio','audio-window','clip','proxy','thumbnail','reframe-frame','composition','enhanced-composition','clip-edit'] as const;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const identity = { workspaceId: id, assetId: id, attemptId: id, sha256: z.string().regex(/^[a-f0-9]{64}$/),
  timeoutMs: z.number().int().positive().max(2147483647) };
const requestSchema = z.discriminatedUnion('operation', [
  z.object({ ...identity, operation: z.literal('audio') }).strict(),
  z.object({ ...identity, operation: z.literal('audio-window'), artifactId: id,
    startMs: z.number().int().min(0).max(86400000), endMs: z.number().int().positive().max(86400000) }).strict(),
  z.object({ ...identity, operation: z.literal('proxy') }).strict(),
  z.object({ ...identity, operation: z.literal('thumbnail') }).strict(),
  z.object({ ...identity, operation: z.literal('clip'), selectionId: id }).strict(),
  z.object({ ...identity, operation: z.literal('reframe-frame'), frameIndex: z.number().int().min(0).max(1999) }).strict(),
  z.object({ ...identity, operation: z.literal('composition') }).strict(),
  z.object({ ...identity, operation: z.literal('enhanced-composition') }).strict(),
  z.object({ ...identity, operation: z.literal('clip-edit') }).strict(),
]);
export type MediaOperationRequest = z.infer<typeof requestSchema>;
export interface MediaArtifactResult {
  operation: MediaOperationRequest['operation']; storageKey: string; sha256: string;
  sizeBytes: number; contentType: string; probe: string;
  executionVersion: string;
}
export interface MediaOperationBroker {
  transform(request: MediaOperationRequest, signal?: AbortSignal): Promise<MediaArtifactResult>;
}
export function parseMediaOperation(value: unknown, maxTimeoutMs = 2147483647): MediaOperationRequest {
  const result = requestSchema.safeParse(value);
  if (!result.success || result.data.timeoutMs > maxTimeoutMs || (result.data.operation === 'audio-window' &&
      (result.data.endMs <= result.data.startMs || result.data.endMs-result.data.startMs > 30000)))
    throw new MediaValidationError('MEDIA_PATH_NOT_ALLOWED', 'Invalid isolated media operation');
  return result.data;
}
export function operationArtifactPrefix(request: Pick<MediaOperationRequest, 'workspaceId'|'assetId'|'attemptId'>) {
  for (const value of [request.workspaceId, request.assetId, request.attemptId]) if (!id.safeParse(value).success)
    throw new MediaValidationError('MEDIA_PATH_NOT_ALLOWED', 'Invalid isolated media identity');
  return `workspaces/${request.workspaceId}/media-executions/${request.assetId}/${request.attemptId}/`;
}
export function validateMediaArtifact(request: MediaOperationRequest, result: MediaArtifactResult): void {
  if (!result || typeof result.storageKey !== 'string' || typeof result.sha256 !== 'string' ||
      typeof result.executionVersion !== 'string')
    throw new MediaValidationError('UNREADABLE_MEDIA', 'Invalid isolated media artifact');
  const suffix = result.storageKey.slice(operationArtifactPrefix(request).length);
  const audio = request.operation === 'audio' || request.operation === 'audio-window';
  const extension = audio ? 'flac' : request.operation === 'thumbnail' ? 'jpg' : request.operation === 'reframe-frame' ? 'ppm' : 'mp4';
  if (!result || Object.keys(result).sort().join(',') !== 'contentType,executionVersion,operation,probe,sha256,sizeBytes,storageKey' ||
      result.operation !== request.operation || !result.storageKey.startsWith(operationArtifactPrefix(request)) ||
      !new RegExp(`^[a-f0-9-]{36}/[a-f0-9]{64}\\.${extension}$`).test(suffix) ||
      !/^[a-f0-9]{64}$/.test(result.sha256) || !suffix.endsWith(`${result.sha256}.${extension}`) ||
      !/^s2d-media-operations-v2@sha256:[a-f0-9]{64}$/.test(result.executionVersion) ||
      !Number.isSafeInteger(result.sizeBytes) || result.sizeBytes <= 0 ||
      typeof result.probe !== 'string' || Buffer.byteLength(result.probe) > 262144 ||
      result.contentType !== (audio ? 'audio/flac' : request.operation === 'thumbnail' ? 'image/jpeg' : request.operation === 'reframe-frame' ? 'image/x-portable-pixmap' : 'video/mp4'))
    throw new MediaValidationError('UNREADABLE_MEDIA', 'Invalid isolated media artifact');
  validateOperationProbe(request.operation, result.probe, result.sizeBytes);
}
export function validateOperationProbe(operation: MediaOperationRequest['operation'], raw: string, sizeBytes: number): MediaProbe | undefined {
  if (['clip','proxy','composition','enhanced-composition','clip-edit'].includes(operation)) {
    const value = parseFfprobeJson(raw);
    if (value.sizeBytes !== sizeBytes || value.videoStreamCount !== 1 || value.audioStreamCount > 1 ||
        value.videoCodec !== 'h264' || value.pixelFormat !== 'yuv420p' ||
        (value.audioStreamCount && value.audioCodec !== 'aac') || value.width % 2 || value.height % 2 ||
        Math.max(value.width, value.height) > 3840 || !value.containerFormat.split(',').includes('mp4'))
      throw new MediaValidationError('UNREADABLE_MEDIA', 'Invalid isolated video output');
    return value;
  }
  let value: { format?: { format_name?: string; size?: string; duration?: string }; streams?: Array<{
    codec_type?: string; codec_name?: string; sample_rate?: string; channels?: number; width?: number; height?: number }> };
  try { value = JSON.parse(raw); } catch { throw new MediaValidationError('UNREADABLE_MEDIA', 'Invalid isolated output metadata'); }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MediaValidationError('UNREADABLE_MEDIA', 'Invalid isolated output metadata');
  const streams = value.streams, stream = streams?.[0];
  const valid = value.format && Number(value.format.size) === sizeBytes && streams?.length === 1 && stream &&
    (operation === 'reframe-frame' ? stream.codec_name === 'ppm' && stream.codec_type === 'video' && stream.width === 320 && stream.height === 240 && sizeBytes <= 230500 :
      operation === 'audio' || operation === 'audio-window' ? value.format.format_name === 'flac' && Number(value.format.duration) > 0 &&
      Number.isFinite(Number(value.format.duration)) && stream.codec_type === 'audio' && stream.codec_name === 'flac' &&
      stream.sample_rate === '16000' && stream.channels === 1 : stream.codec_type === 'video' && stream.codec_name === 'mjpeg' &&
      Number.isInteger(stream.width) && stream.width! > 0 && stream.width! <= 640 &&
      Number.isInteger(stream.height) && stream.height! > 0 && stream.height! <= 3840);
  if (!valid) throw new MediaValidationError('UNREADABLE_MEDIA', 'Invalid isolated output metadata');
}

export async function isolatedMediaOperation(request: MediaOperationRequest, broker?: MediaOperationBroker, signal?: AbortSignal) {
  parseMediaOperation(request);
  if (!broker) throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Trusted media broker is unavailable');
  const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(request.timeoutMs)]) : AbortSignal.timeout(request.timeoutMs);
  combined.throwIfAborted();
  let abort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => reject(new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Isolated media operation interrupted'));
    combined.addEventListener('abort', abort, { once: true });
  });
  try {
    const result = await Promise.race([broker.transform(request, combined), interrupted]);
    combined.throwIfAborted(); validateMediaArtifact(request, result); return result;
  } finally { combined.removeEventListener('abort', abort); }
}
