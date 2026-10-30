import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer, request, type Server, type IncomingMessage, type ServerResponse} from 'node:http';
import {gzipSync} from 'node:zlib';
import type {AddressInfo} from 'node:net';
import {describe, expect, it} from 'vitest';
import {z} from '../../packages/shared/node_modules/zod';

const api = createRequire(resolve('apps/api/package.json'));
const platform = createRequire(api.resolve('@nestjs/platform-express'));
const expressRequire = createRequire(platform.resolve('express'));
type Middleware = (req: IncomingMessage, res: ServerResponse, next: (error?: {status?: number}) => void) => void;
const bodyParser = expressRequire('body-parser') as {json: (options: {limit: string; verify: (req: IncomingMessage, res: ServerResponse, buffer: Buffer) => void}) => Middleware};
// Resolve runtime packages through their real introducers, not a root test-only copy.
async function send(server: Server, body: Buffer, headers: Record<string, string>) {
  const port = (server.address() as AddressInfo).port;
  return new Promise<number>((accept, reject) => {
    const req = request({host: '127.0.0.1', port, method: 'POST', path: '/', headers: {...headers, 'content-length': String(body.length)}}, res => {res.resume(); res.on('end', () => accept(res.statusCode!));});
    req.setTimeout(2000, () => req.destroy(new Error('Fixture request deadline')));
    req.on('error', reject); req.end(body);
  });
}
async function withParser(run: (server: Server) => Promise<void>) {
  const middleware = bodyParser.json({limit: '1kb', verify: (_req, _res, buffer) => {if (!buffer.length) throw new Error('Empty fixture');}});
  const server = createServer((req, res) => middleware(req, res, (error?: {status?: number}) => {res.statusCode = error?.status ?? (error ? 400 : 200); res.end();}));
  await new Promise<void>(accept => server.listen(0, '127.0.0.1', accept));
  try {await run(server);} finally {await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept()));}
}
describe('request-facing dependency security', () => {
  it('accepts ordinary compressed JSON', async () => withParser(async server => {
    expect(await send(server, gzipSync('{"valid":true}'), {'content-type':'application/json','content-encoding':'gzip'})).toBe(200);
  }));
  it('handles trailing compressed garbage and remains available for a subsequent request', async () => withParser(async server => {
    const status = await send(server, Buffer.concat([gzipSync('{"valid":true}'), Buffer.from('invalid-trailer')]), {'content-type':'application/json','content-encoding':'gzip'});
    expect(status).toBe(400);
    expect(await send(server, Buffer.from('{"still":"available"}'), {'content-type':'application/json'})).toBe(200);
  }));
  it('retains decompressed body-size enforcement', async () => withParser(async server => {
    expect(await send(server, gzipSync(JSON.stringify({value:'x'.repeat(2048)})), {'content-type':'application/json','content-encoding':'gzip'})).toBe(413);
  }));
  it('rejects oversized constrained collections before validating their elements', () => {
    let visits = 0;
    const schema = z.array(z.preprocess(value => {visits++; return value;}, z.string())).max(2);
    const result = schema.safeParse(Array.from({length:1000}, () => 123));
    expect(result.success).toBe(false); expect(visits).toBe(0);
    if (!result.success) expect(result.error.issues.map(issue => issue.code)).toEqual(['too_big']);
    expect(schema.parse(['valid'])).toEqual(['valid']);
  });
  it('parses deeply nested mail groups in a bounded child without recursive stack exhaustion', () => {
    const jobs = createRequire(resolve('workers/jobs/package.json'));
    const parser = jobs.resolve('nodemailer/lib/addressparser');
    const code = `const parse=require(${JSON.stringify(parser)});const value=parse('g:'.repeat(10000)+'fixture@example.invalid;');if(!Array.isArray(value))throw Error('Invalid parse result');process.stdout.write('BOUNDED_PARSE');`;
    expect(execFileSync(process.execPath, ['--max-old-space-size=64', '-e', code], {timeout:3000, maxBuffer:4096, windowsHide:true}).toString()).toBe('BOUNDED_PARSE');
  });
});
