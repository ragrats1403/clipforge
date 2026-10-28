import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import { afterEach, expect, it } from 'vitest';

const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { ExpressAdapter } = apiRequire('@nestjs/platform-express');
let server: Server | undefined;
afterEach(async () => { if(server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); server=undefined; } });

it.each([false, true])('uses Express trusted-hop policy, never the raw leftmost forwarded header (proxy=%s)', async trusted => {
  const app = new ExpressAdapter().getInstance();
  // Match main.ts: disabled by default, one hop only when explicitly configured.
  if(trusted) app.set('trust proxy',1);
  app.get('/ip', (req: {ip:string}, res: {json:(value:unknown)=>void}) => res.json({ip:req.ip}));
  server=createServer(app);
  await new Promise<void>(resolve=>server!.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as {port:number}).port;
  const response=await fetch(`http://127.0.0.1:${port}/ip`,{headers:{'x-forwarded-for':'attacker-controlled, 198.51.100.5','x-real-ip':'attacker-controlled','forwarded':'for=attacker-controlled'}});
  expect(await response.json()).toEqual({ip:trusted?'198.51.100.5':'127.0.0.1'});
});
