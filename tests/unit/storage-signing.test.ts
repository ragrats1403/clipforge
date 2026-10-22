import { expect, it } from 'vitest';
import { S3ObjectStorage } from '../../packages/storage/src/index.js';

it('signs browser URLs for the public endpoint without changing internal storage configuration', async () => {
  const storage = new S3ObjectStorage({ endpoint: 'http://minio:9000', publicEndpoint: 'https://staging.example.test', region: 'us-east-1', bucket: 'private-test-bucket', accessKeyId: 'test-access-id', secretAccessKey: 'disposable-test-only-secret', forcePathStyle: true });
  for (const url of [await storage.createSignedUploadUrl('probe.mp4', 'video/mp4', 60), await storage.createSignedDownloadUrl('probe.mp4', 'video.mp4', 60)]) {
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://staging.example.test');
    expect(parsed.pathname).toBe('/private-test-bucket/probe.mp4');
    expect(parsed.searchParams.has('X-Amz-Signature')).toBe(true);
  }
});

it('preserves existing signing behavior when no public endpoint is configured', async () => {
  const storage = new S3ObjectStorage({ endpoint: 'http://minio:9000', region: 'us-east-1', bucket: 'private-test-bucket', accessKeyId: 'test-access-id', secretAccessKey: 'disposable-test-only-secret', forcePathStyle: true });
  expect(new URL(await storage.createSignedUploadUrl('probe.mp4', 'video/mp4', 60)).origin).toBe('http://minio:9000');
});
