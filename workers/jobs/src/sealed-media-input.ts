import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdtemp, open, realpath, rm, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ObjectStorageProvider } from '@clip/storage';

/** Shared broker-only materialization. Only an authorized storage identity enters
 * this function; no worker-provided pathname is consumed or returned. */
export async function withSealedMediaInput<T>(objects: ObjectStorageProvider, stagingRoot: string,
  source: { key: string; sizeBytes: number; etag?: string }, sha256: string, signal: AbortSignal,
  execute: (input: FileHandle, scratch: string) => Promise<T>): Promise<T> {
  const root = resolve(stagingRoot), info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(root) !== root ||
      (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.())))
    throw new Error('UNSAFE_MEDIA_STAGING');
  signal.throwIfAborted();
  const scratch = await mkdtemp(join(root, 'media-')); let input: FileHandle | undefined;
  try {
    await chmod(scratch, 0o700);
    const path = join(scratch, 'input.media');
    await objects.downloadToFile(source.key, path, { ...source, sha256, signal });
    const staged = await lstat(path);
    if (!staged.isFile() || staged.isSymbolicLink()) throw new Error('INVALID_MEDIA_INPUT');
    input = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = await input.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.size !== source.sizeBytes ||
        opened.dev !== staged.dev || opened.ino !== staged.ino) throw new Error('INVALID_MEDIA_INPUT');
    const hash = createHash('sha256');
    for await (const chunk of input.createReadStream({ autoClose: false, start: 0, end: source.sizeBytes-1 })) {
      signal.throwIfAborted(); hash.update(chunk);
    }
    if (hash.digest('hex') !== sha256) throw new Error('INVALID_MEDIA_INPUT');
    await chmod(path, 0o400); signal.throwIfAborted();
    return await execute(input, scratch);
  } finally {
    try { await input?.close(); }
    finally { await rm(scratch, { recursive: true, force: true }); }
  }
}
