import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3ObjectStorage } from '@clip/storage';

// Same contract as the media and worker integration fixtures; no canonical config.
const prefix = `ci-storage-compatibility/${randomUUID()}/`;
const bucket = `clip-ci-compat-${randomUUID()}`;
const storage = new S3ObjectStorage({ endpoint: 'http://localhost:9000', region: 'us-east-1', bucket, accessKeyId: 'clip_dev_access', secretAccessKey: 'clip_dev_secret_key', forcePathStyle: true });
const keys: string[] = [];
let scratch = '';
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'clip-storage-compatibility-'));
  await storage.ensureBucket();
});
afterAll(async () => {
  for (const key of keys) await storage.deleteObject(key);
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

describe('disposable S3 server compatibility through application client', () => {
  it('creates/checks the bucket and reports readiness', async () => {
    await storage.ensureBucket();
    await expect(storage.healthCheck()).resolves.toBeUndefined();
    expect((await fetch('http://localhost:9000/minio/health/live')).status).toBe(200);
  });
  it('uploads, heads, lists, downloads and deletes private worker artifacts', async () => {
    const key = `${prefix}artifact.json`; keys.push(key);
    const body = Buffer.from('{"fixture":"disposable-ci-artifact"}');
    const file = join(scratch, 'artifact.json'); await writeFile(file, body);
    expect((await storage.putFile(key, file, 'application/json')).sizeBytes).toBe(body.length);
    expect(await storage.getObjectMetadata(key)).toMatchObject({ key, contentType: 'application/json', sizeBytes: body.length, etag:expect.any(String) });
    expect((await storage.listObjects(prefix, 10)).map(o => o.key)).toContain(key);
    const target = join(scratch, 'download.json'); await storage.downloadToFile(key, target);
    expect(await readFile(target)).toEqual(body);
    expect((await fetch(`http://localhost:9000/${bucket}/${key}`)).status).toBe(403);
    await storage.deleteObject(key);
    expect((await storage.listObjects(prefix, 10)).map(o => o.key)).not.toContain(key);
    await expect(storage.getObjectMetadata(key)).rejects.toThrow();
  });
  it('accepts authenticated signed uploads/downloads and rejects tampering', async () => {
    const key = `${prefix}signed.txt`; keys.push(key);
    const upload = await storage.createSignedUploadUrl(key, 'text/plain', 60);
    expect((await fetch(upload, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'signed-ci-fixture' })).ok).toBe(true);
    const download = await storage.createSignedDownloadUrl(key, 'fixture.txt', 60);
    const response = await fetch(download);
    expect(response.ok).toBe(true); expect(await response.text()).toBe('signed-ci-fixture');
    const tampered = new URL(download); tampered.searchParams.set('X-Amz-Signature', '0'.repeat(64));
    expect((await fetch(tampered)).status).toBe(403);
  });
  it('conditionally snapshots bytes and rejects stale-copy and bounded-read identities', async () => {
    const key=`${prefix}mutable`,frozen=`${prefix}frozen`;keys.push(key,frozen);
    await storage.putObject(key,Buffer.from('first'),'text/plain');
    const before=await storage.getObjectMetadata(key);
    const copy=await storage.freezeUpload(key,frozen,before);
    await storage.putObject(key,Buffer.from('later'),'text/plain');
    await expect(storage.freezeUpload(key,`${prefix}stale`,before)).rejects.toThrow();
    const target=join(scratch,'frozen');await storage.downloadToFile(copy.key,target,{sizeBytes:5,etag:copy.etag!});
    expect(await readFile(target,'utf8')).toBe('first');
    await expect(storage.downloadToFile(copy.key,target,{sizeBytes:4,etag:copy.etag!})).rejects.toThrow();
    await expect(storage.downloadToFile(copy.key,target,{sizeBytes:5,etag:copy.etag!,sha256:'0'.repeat(64)})).rejects.toThrow();
  });
  it('supports in-memory artifact upload', async () => {
    const key = `${prefix}result.txt`; keys.push(key);
    expect((await storage.putObject(key, Buffer.from('result'), 'text/plain')).sizeBytes).toBe(6);
    expect((await storage.getObjectMetadata(key)).sizeBytes).toBe(6);
  });
});
