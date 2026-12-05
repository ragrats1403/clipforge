import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import type { ObjectStorageProvider } from '@clip/storage';
import type { PrismaClient } from '@clip/database';
import { MediaValidationError } from '@clip/video-engine';
import { isolatedMediaOperation, type MediaOperationBroker, type MediaOperationRequest } from '@clip/video-engine/isolated-media';

/** Materialize only a broker-validated, attempt-scoped artifact. Temporary broker
 * publication is removed after download; durable artifact publication stays in
 * the existing fenced job processor. */
export async function materializeIsolatedMedia(objects: ObjectStorageProvider, broker: MediaOperationBroker,
  request: MediaOperationRequest, destination: string, signal?: AbortSignal) {
  const result = await isolatedMediaOperation(request, broker, signal);
  try {
    await objects.downloadToFile(result.storageKey, destination, { sizeBytes: result.sizeBytes, sha256: result.sha256,
      ...(signal ? { signal } : {}) });
    const named = await lstat(destination);
    const file = await open(destination, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await file.stat();
      if (!named.isFile() || named.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || info.size !== result.sizeBytes ||
          info.dev !== named.dev || info.ino !== named.ino) throw new Error('ARTIFACT_CHANGED');
      const hash = createHash('sha256');
      for await (const chunk of file.createReadStream({ autoClose: false, start: 0, end: info.size-1 })) {
        signal?.throwIfAborted(); hash.update(chunk);
      }
      if (hash.digest('hex') !== result.sha256) throw new Error('ARTIFACT_CHANGED');
      signal?.throwIfAborted(); return result;
    } finally { await file.close(); }
  } catch { throw new MediaValidationError('SOURCE_INTEGRITY_MISMATCH', 'Isolated artifact changed during materialization'); }
  finally { await objects.deleteObject(result.storageKey, AbortSignal.timeout(5000)).catch(() => undefined); }
}

export function attemptArtifactKey(canonical: string, attemptId: string, sha256: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(attemptId) || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('INVALID_ARTIFACT_IDENTITY');
  return `${canonical}.attempt-${attemptId}-${sha256}`;
}

/** Delete only an unreferenced publication owned by this exact attempt. Unknown
 * DB state retains the object for existing retention rather than deleting data. */
export async function discardUnpublishedAttempt(db: PrismaClient, objects: ObjectStorageProvider, key: string, attemptId: string) {
  if(!key || key.match(/\.attempt-([A-Za-z0-9_-]{1,128})-[a-f0-9]{64}$/)?.[1]!==attemptId) return false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    const found=await Promise.race([db.artifact.findFirst({where:{storageKey:key},select:{id:true}}),
      new Promise<undefined>(resolve=>{timer=setTimeout(()=>resolve(undefined),3000);timer.unref();})]);
    if(found===undefined)return false;
    if(found)return true;
    await objects.deleteObject(key,AbortSignal.timeout(5000));return true;
  }catch{return false;}finally{if(timer)clearTimeout(timer);}
}
