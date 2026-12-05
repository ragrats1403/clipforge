import { randomUUID } from 'node:crypto';
import { request, createServer, type ServerOptions } from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { TLSSocket } from 'node:tls';
import type { ProbeBroker, ProbeIdentity } from '@clip/video-engine/isolated-probe';
import { MediaValidationError, parseFfprobeJson } from '@clip/video-engine';
import { MEDIA_OPERATIONS_VERSION, MEDIA_OPERATION_CAPABILITIES, parseMediaOperation, validateMediaArtifact,
  type MediaOperationRequest, type MediaArtifactResult } from '@clip/video-engine/isolated-media';

export const PROBE_RUNTIME_VERSION = 's2d-native-probe-v1';
export type ProbeRequest = ProbeIdentity & { operation: 'probe'; timeoutMs: number };
interface TlsClientOptions { endpoint: string; ca: Buffer; cert: Buffer; key: Buffer; timeoutMs: number }

async function body(message: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of message) {
    size += chunk.length;
    if (size > limit) throw new Error('BROKER_MESSAGE_LIMIT');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export class HttpsProbeBroker implements ProbeBroker {
  private readonly endpoint: URL;
  constructor(private readonly options: TlsClientOptions) {
    this.endpoint = new URL(options.endpoint);
    if (this.endpoint.protocol !== 'https:' || this.endpoint.username || this.endpoint.password ||
        this.endpoint.pathname !== '/' || this.endpoint.search || this.endpoint.hash ||
        !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0 || options.timeoutMs > 2147483647)
      throw new Error('INVALID_BROKER_CONFIGURATION');
  }
  private exchange(method: string, path: string, value?: unknown, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const payload = value === undefined ? undefined : Buffer.from(JSON.stringify(value));
      const call = request(new URL(path, this.endpoint), {
        method, ca: this.options.ca, cert: this.options.cert, key: this.options.key,
        minVersion: 'TLSv1.3', rejectUnauthorized: true, agent: false,
        ...(signal ? { signal } : {}),
        headers: { 'content-type': 'application/json', ...(payload ? { 'content-length': payload.length } : {}) },
      }, response => {
        void body(response, 524288).then(bytes => {
          if (response.statusCode !== 200)
            throw new MediaValidationError(response.statusCode === 422 ? 'UNREADABLE_MEDIA' : 'MEDIA_ISOLATION_UNAVAILABLE', 'Isolated media broker request failed');
          resolve(JSON.parse(bytes.toString('utf8')));
        }).catch(error => {
          response.destroy();
          reject(error instanceof MediaValidationError ? error : new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Isolated media broker request failed'));
        });
      });
      const timer = setTimeout(() => call.destroy(new Error('BROKER_DEADLINE')), this.options.timeoutMs);
      call.once('close', () => clearTimeout(timer));
      call.once('error', () => reject(new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Isolated media broker request failed')));
      call.end(payload);
    });
  }
  async ready(): Promise<void> {
    const response = await this.exchange('GET', '/v1/ready') as { version?: unknown; ready?: unknown };
    if (response?.version !== PROBE_RUNTIME_VERSION || response.ready !== true)
      throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Media broker is not ready');
  }
  async readyMedia(): Promise<void> {
    const response = await this.exchange('GET', '/v2/ready') as { version?: unknown; ready?: unknown; operations?: unknown };
    if (response?.version !== MEDIA_OPERATIONS_VERSION || response.ready !== true ||
        JSON.stringify(response.operations) !== JSON.stringify(MEDIA_OPERATION_CAPABILITIES))
      throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Media operations are unavailable');
  }
  async transform(value: MediaOperationRequest, signal?: AbortSignal): Promise<MediaArtifactResult> {
    const request = parseMediaOperation(value); signal?.throwIfAborted(); const id = randomUUID();
    const cancel = () => { void this.exchange('DELETE', `/v2/media/${id}`).catch(() => undefined); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const response = await this.exchange('POST', '/v2/media', { id, request }, signal) as { id?: unknown; artifact?: MediaArtifactResult };
      signal?.throwIfAborted();
      if (response?.id !== id || !response.artifact) throw new Error('BROKER_INVALID_RESULT');
      validateMediaArtifact(request, response.artifact); return response.artifact;
    } catch (error) {
      cancel(); if (error instanceof MediaValidationError) throw error;
      throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Isolated media request failed');
    } finally { signal?.removeEventListener('abort', cancel); }
  }
  async probe(value: ProbeRequest, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const id = randomUUID();
    const cancel = () => { void this.exchange('DELETE', `/v1/probe/${id}`).catch(() => undefined); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const response = await this.exchange('POST', '/v1/probe', { id, request: value }, signal) as { id?: unknown; output?: unknown };
      signal?.throwIfAborted();
      if (response?.id !== id || typeof response.output !== 'string' || Buffer.byteLength(response.output) > 262144)
        throw new Error('BROKER_INVALID_RESULT');
      parseFfprobeJson(response.output);
      return response.output;
    } catch (error) {
      cancel();
      if (error instanceof MediaValidationError) throw error;
      throw new MediaValidationError('UNREADABLE_MEDIA', 'Isolated media broker request failed');
    } finally { signal?.removeEventListener('abort', cancel); }
  }
}

/** mTLS proves certificate possession; exact certificate pins map to worker IDs.
 * Neither CN nor a submitted worker ID establishes the execution principal. */
export function createProbeHostServer(tls: ServerOptions, peers: ReadonlyMap<string, string>,
  ready: () => Promise<void>,
  execute: (workerId: string, id: string, request: ProbeRequest, signal: AbortSignal) => Promise<string>,
  executeMedia?: (workerId: string, id: string, request: MediaOperationRequest, signal: AbortSignal) => Promise<MediaArtifactResult>) {
  const active = new Map<string, { peer: string; controller: AbortController }>();
  const seen = new Set<string>(); // Bounded; restart does not bypass runtime journal replay rejection.
  const server = createServer({ ...tls, requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.3' }, (req, res) => {
    const controller = new AbortController();
    req.once('aborted', () => controller.abort());
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    const send = (status: number, value: object) => {
      if (!res.destroyed) res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
    };
    void (async () => {
      const socket = req.socket as TLSSocket;
      const pin = socket.getPeerCertificate().fingerprint256;
      const workerId = socket.authorized && pin ? peers.get(pin) : undefined;
      if (!workerId) { send(403, { error: 'BROKER_UNAUTHORIZED' }); return; }
      if (req.method === 'GET' && req.url === '/v1/ready') {
        await ready(); send(200, { ready: true, version: PROBE_RUNTIME_VERSION }); return;
      }
      if (req.method === 'GET' && req.url === '/v2/ready' && executeMedia) {
        await ready(); send(200, { ready: true, version: MEDIA_OPERATIONS_VERSION, operations: MEDIA_OPERATION_CAPABILITIES }); return;
      }
      const cancel = /^\/(?:v1\/probe|v2\/media)\/([a-f0-9-]{36})$/.exec(req.url ?? '');
      if (req.method === 'DELETE' && cancel) {
        const operation = active.get(cancel[1]!);
        if (operation && operation.peer !== pin) { send(403, { error: 'BROKER_UNAUTHORIZED' }); return; }
        operation?.controller.abort(); send(200, { cancelled: Boolean(operation) }); return;
      }
      const media = req.url === '/v2/media' && Boolean(executeMedia);
      if (req.method !== 'POST' || (req.url !== '/v1/probe' && !media)) { send(404, { error: 'BROKER_OPERATION_REJECTED' }); return; }
      const payload = JSON.parse((await body(req, 4096)).toString('utf8')) as { id?: string; request?: ProbeRequest };
      if (!payload || Object.keys(payload).sort().join(',') !== 'id,request' ||
          typeof payload.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(payload.id) || !payload.request)
        throw new Error('INVALID_REQUEST');
      if (active.size || seen.size >= 100000 || seen.has(payload.id)) { send(409, { error: 'BROKER_BUSY_OR_REPLAY' }); return; }
      seen.add(payload.id); active.set(payload.id, { peer: pin!, controller });
      try {
        controller.signal.throwIfAborted();
        await ready();
        if (media) {
          const request = parseMediaOperation(payload.request);
          const artifact = await executeMedia!(workerId, payload.id, request, controller.signal);
          controller.signal.throwIfAborted(); validateMediaArtifact(request, artifact);
          send(200, { id: payload.id, artifact }); return;
        }
        const output = await execute(workerId, payload.id, payload.request, controller.signal);
        controller.signal.throwIfAborted();
        if (typeof output !== 'string' || Buffer.byteLength(output) > 262144) throw new Error('INVALID_RESULT');
        parseFfprobeJson(output);
        send(200, { id: payload.id, output });
      } finally { active.delete(payload.id); }
    })().catch(error => {
      const mediaFailure = error instanceof MediaValidationError && error.code !== 'MEDIA_ISOLATION_UNAVAILABLE';
      send(mediaFailure ? 422 : 503, { error: mediaFailure ? 'UNREADABLE_MEDIA' : 'MEDIA_ISOLATION_UNAVAILABLE' });
    });
  });
  server.requestTimeout = 10000; server.headersTimeout = 10000;
  server.maxConnections = 16;
  server.on('close', () => { for (const operation of active.values()) operation.controller.abort(); });
  return server;
}
