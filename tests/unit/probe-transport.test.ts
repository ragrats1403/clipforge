import { X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { request } from 'node:https';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProbeHostServer, HttpsProbeBroker, type ProbeRequest } from '../../workers/jobs/src/probe-transport.js';
import { productionProbeBroker } from '../../workers/jobs/src/probe-bootstrap.js';
import { invokeNativeRuntime } from '../../workers/jobs/src/native-probe-executor.js';
import { operationArtifactPrefix, type MediaArtifactResult, type MediaOperationRequest } from '@clip/video-engine/isolated-media';

const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
let root: string, ca: Buffer, serverCert: Buffer, serverKey: Buffer, cert: Buffer, key: Buffer, outsiderCert: Buffer, outsiderKey: Buffer;
const output = JSON.stringify({ format: { format_name: 'mov', duration: '1', size: '100' },
  streams: [{ codec_type: 'video', codec_name: 'h264', width: 64, height: 64, avg_frame_rate: '25/1' }] });
const probeRequest: ProbeRequest = { workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', sha256: 'a'.repeat(64), operation: 'probe', timeoutMs: 1000 };

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 's2d-tls-'));
  const run = (...args: string[]) => execFileSync(openssl, args, { cwd: root, stdio: 'ignore', windowsHide: true });
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '1', '-subj', '/CN=s2d-test-ca');
  for (const name of ['server', 'client', 'outsider']) {
    run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`);
    await writeFile(join(root, 'extensions'), name === 'server' ? 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' : 'extendedKeyUsage=clientAuth\n');
    run('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.crt`, '-days', '1', '-extfile', 'extensions');
  }
  [ca, serverCert, serverKey, cert, key, outsiderCert, outsiderKey] = await Promise.all(
    ['ca.crt', 'server.crt', 'server.key', 'client.crt', 'client.key', 'outsider.crt', 'outsider.key'].map(file => readFile(join(root, file))));
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

async function host(execute: Parameters<typeof createProbeHostServer>[3], ready = async () => {}, media?: Parameters<typeof createProbeHostServer>[4]) {
  const server = createProbeHostServer({ ca, cert: serverCert, key: serverKey },
    new Map([[new X509Certificate(cert).fingerprint256, 'authenticated-worker']]), ready, execute, media);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('TEST_LISTEN');
  const endpoint = `https://127.0.0.1:${address.port}`;
  const broker = new HttpsProbeBroker({ endpoint, ca, cert, key, timeoutMs: 2000 });
  return { server, endpoint, broker, async close() {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  } };
}

describe('real mTLS transport, simulated authorized executor', () => {
  const mediaRequest: MediaOperationRequest = { ...probeRequest, operation: 'audio' };
  const artifact = (id: string): MediaArtifactResult => ({ operation: 'audio',
    storageKey: `${operationArtifactPrefix(mediaRequest)}${id}/${'b'.repeat(64)}.flac`, sha256: 'b'.repeat(64),
    sizeBytes: 100, contentType: 'audio/flac', executionVersion: 's2d-media-operations-v2@sha256:'+'e'.repeat(64),
    probe: JSON.stringify({ format: { format_name: 'flac', duration: '1', size: '100' },
      streams: [{ codec_type: 'audio', codec_name: 'flac', channels: 1, sample_rate: '16000' }] }) });
  it('uses the same pinned mTLS principal for versioned media operations', async () => {
    const execute = vi.fn(async (_worker: string, id: string) => artifact(id));
    const h = await host(async () => output, async () => {}, execute);
    try {
      await h.broker.readyMedia(); await h.broker.ready();
      const result = await h.broker.transform(mediaRequest);
      expect(result.operation).toBe('audio'); expect(execute.mock.calls[0]![0]).toBe('authenticated-worker');
      const outsider = new HttpsProbeBroker({ endpoint: h.endpoint, ca, cert: outsiderCert, key: outsiderKey, timeoutMs: 1000 });
      await expect(outsider.transform(mediaRequest)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
      expect(execute).toHaveBeenCalledOnce();
    } finally { await h.close(); }
  });
  it('does not advertise media capability on a legacy probe-only server', async () => {
    const h = await host(async () => output);
    try { await h.broker.ready(); await expect(h.broker.readyMedia()).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' }); }
    finally { await h.close(); }
  });
  it('cancels actual v2 transport work on disconnect', async () => {
    let began!: () => void, ended!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    const stopped = new Promise<void>(resolve => { ended = resolve; });
    const h = await host(async () => output, async () => {}, async (_worker, id, _request, signal) => {
      began(); await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      ended(); return artifact(id);
    });
    try {
      const controller = new AbortController(); const result = h.broker.transform(mediaRequest, controller.signal);
      await started; controller.abort(); await expect(result).rejects.toBeDefined(); await stopped;
    } finally { await h.close(); }
  });
  it('authenticates a pinned certificate, maps worker identity and validates the probe response', async () => {
    const execute = vi.fn(async () => output); const h = await host(execute);
    try {
      await h.broker.ready(); expect(await h.broker.probe(probeRequest)).toBe(output);
      expect(execute).toHaveBeenCalledWith('authenticated-worker', expect.stringMatching(/^[a-f0-9-]{36}$/), probeRequest, expect.any(AbortSignal));
    } finally { await h.close(); }
  });
  it('rejects a CA-valid certificate that is not pinned', async () => {
    const execute = vi.fn(); const h = await host(execute);
    try {
      const broker = new HttpsProbeBroker({ endpoint: h.endpoint, ca, cert: outsiderCert, key: outsiderKey, timeoutMs: 2000 });
      await expect(broker.probe(probeRequest)).rejects.toThrow('Isolated media broker request failed');
      expect(execute).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });
  it('rejects transport without a client certificate', async () => {
    const execute = vi.fn(); const h = await host(execute);
    try {
      await expect(new Promise((resolve, reject) => {
        const req = request(h.endpoint+'/v1/ready', { ca, minVersion: 'TLSv1.3' }, res => resolve(res.statusCode));
        req.on('error', reject); req.end();
      })).rejects.toThrow();
      expect(execute).not.toHaveBeenCalled();
    } finally { await h.close(); }
  });
  it('fails readiness when native capability validation fails', async () => {
    const execute = vi.fn(); const h = await host(execute, async () => { throw new Error('PRIVATE_HOST_PATH'); });
    try { await expect(h.broker.ready()).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' }); expect(execute).not.toHaveBeenCalled(); }
    finally { await h.close(); }
  });
  it.each(['invalid-json', JSON.stringify({ streams: [] }), 'x'.repeat(262145)])('rejects malformed or oversized output', async result => {
    const h = await host(async () => result);
    try { await expect(h.broker.probe(probeRequest)).rejects.toThrow('Isolated media broker request failed'); }
    finally { await h.close(); }
  });
  it('delivers real cancellation to the executing host request', async () => {
    let entered!: () => void, stopped!: () => void;
    const began = new Promise<void>(resolve => { entered = resolve; });
    const ended = new Promise<void>(resolve => { stopped = resolve; });
    const h = await host(async (_worker, _id, _value, signal) => {
      entered(); await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      stopped(); return output;
    });
    try {
      const controller = new AbortController(); const pending = h.broker.probe(probeRequest, controller.signal);
      await began; controller.abort(); await expect(pending).rejects.toThrow(); await ended;
    } finally { await h.close(); }
  });
  it('a real transport timeout aborts the host execution', async () => {
    let stopped!: () => void;
    const ended = new Promise<void>(resolve => { stopped = resolve; });
    const h = await host(async (_worker, _id, _value, signal) => {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      stopped(); return output;
    });
    try {
      const broker = new HttpsProbeBroker({ endpoint: h.endpoint, ca, cert, key, timeoutMs: 200 });
      await expect(broker.probe(probeRequest)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
      await ended;
    } finally { await h.close(); }
  });
  it('rejects replayed request IDs before executing twice', async () => {
    const execute = vi.fn(async () => output); const h = await host(execute);
    const raw = () => new Promise<number | undefined>((resolve, reject) => {
      const req = request(h.endpoint+'/v1/probe', { method: 'POST', ca, cert, key, minVersion: 'TLSv1.3' }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', request: probeRequest }));
    });
    try { expect(await raw()).toBe(200); expect(await raw()).toBe(409); expect(execute).toHaveBeenCalledOnce(); }
    finally { await h.close(); }
  });
  it('rejects insecure endpoint configuration', () => {
    expect(() => new HttpsProbeBroker({ endpoint: 'http://localhost', ca, cert, key, timeoutMs: 1000 })).toThrow('INVALID_BROKER_CONFIGURATION');
  });
  it('requires production configuration and has no native fallback', async () => {
    await expect(productionProbeBroker({ NODE_ENV: 'production' })).rejects.toThrow('MEDIA_ISOLATION_CONFIGURATION_REQUIRED');
    expect(await productionProbeBroker({ NODE_ENV: 'test' })).toBeUndefined();
    if (process.platform !== 'linux')
      await expect(invokeNativeRuntime({ python: 'must-not-run', script: 'must-not-run', policy: 'missing', timeoutMs: 1, cleanupTimeoutMs: 1 }, 'check')).rejects.toThrow('Native Linux media host is required');
  });
});
