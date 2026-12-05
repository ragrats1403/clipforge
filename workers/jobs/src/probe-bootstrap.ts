import { readFile } from 'node:fs/promises';
import { HttpsProbeBroker } from './probe-transport.js';

/** Operator-owned configuration only. No public request can set endpoint/TLS. */
export async function productionProbeBroker(env: NodeJS.ProcessEnv): Promise<HttpsProbeBroker | undefined> {
  if (env.NODE_ENV !== 'production') return undefined;
  const { MEDIA_BROKER_URL: endpoint, MEDIA_BROKER_CA_FILE: ca, MEDIA_BROKER_CERT_FILE: cert, MEDIA_BROKER_KEY_FILE: key } = env;
  if (!endpoint || !ca || !cert || !key) throw new Error('MEDIA_ISOLATION_CONFIGURATION_REQUIRED');
  const timeoutMs = Math.max(Number(env.MEDIA_PROCESS_TIMEOUT_MS ?? 300000), Number(env.RENDER_PROCESS_TIMEOUT_MS ?? 1800000),
    Number(env.REFRAME_PROCESS_TIMEOUT_MS ?? 300000), Number(env.FINAL_COMPOSITION_PROCESS_TIMEOUT_MS ?? 1800000));
  const broker = new HttpsProbeBroker({ endpoint, ca: await readFile(ca), cert: await readFile(cert), key: await readFile(key), timeoutMs });
  await broker.ready();
  await broker.readyMedia();
  return broker;
}
