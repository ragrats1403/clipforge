import { MediaValidationError, parseFfprobeJson, type MediaProbe } from './index.js';

// Trusted host adapter resolves this identity to a sealed input. No caller paths,
// executable names, command arguments or quota defaults cross this boundary.
export interface ProbeIdentity {
  workspaceId: string;
  assetId: string;
  attemptId: string;
  sha256: string;
}
export interface ProbeBroker {
  probe(request: ProbeIdentity & { operation: 'probe'; timeoutMs: number }, signal?: AbortSignal): Promise<string>;
}
export async function isolatedProbe(
  identity: ProbeIdentity, timeoutMs: number, broker?: ProbeBroker, signal?: AbortSignal,
): Promise<MediaProbe> {
  const keys = Object.keys(identity);
  if (keys.length !== 4 || !['workspaceId', 'assetId', 'attemptId', 'sha256'].every(k => keys.includes(k)) ||
      ![identity.workspaceId, identity.assetId, identity.attemptId].every(v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)) ||
      !/^[a-f0-9]{64}$/.test(identity.sha256) || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
    throw new MediaValidationError('MEDIA_PATH_NOT_ALLOWED', 'Invalid isolated media identity');
  if (!broker) throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Trusted media broker is unavailable');
  const deadline = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  combined.throwIfAborted();
  let abort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => reject(new MediaValidationError('UNREADABLE_MEDIA', 'Isolated probe interrupted'));
    combined.addEventListener('abort', abort, { once: true });
  });
  try {
    const output = await Promise.race([broker.probe({ ...identity, operation: 'probe', timeoutMs }, combined), interrupted]);
    if (Buffer.byteLength(output) > 262144) throw new Error('OUTPUT_LIMIT');
    return parseFfprobeJson(output);
  } catch (error) {
    if (error instanceof MediaValidationError && error.code === 'MEDIA_ISOLATION_UNAVAILABLE')
      throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Trusted media broker is unavailable');
    throw new MediaValidationError('UNREADABLE_MEDIA', 'Isolated probe failed');
  } finally { combined.removeEventListener('abort', abort); }
}
