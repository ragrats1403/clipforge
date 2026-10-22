import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
const seconds = Number(process.argv[2] ?? 180);
if (!Number.isInteger(seconds) || seconds < 30 || seconds > 600) throw new Error('Observation must be bounded to 30–600 seconds');
const directory = '.deploy-test-3f1';
await mkdir(directory, { recursive: true });
const started = Date.now(), samples = [], file = `${directory}/observation-${started}.json`;
const run = args => execFileSync('docker', args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const httpsProbe = () => new Promise(resolve => {
  const request = get('https://localhost:8443/api/health/ready', { rejectUnauthorized: false, timeout: 5000 }, response => { response.resume(); resolve(response.statusCode ?? 0); });
  request.on('error', () => resolve(0)); request.on('timeout', () => request.destroy());
});
do {
  const sample = { at: new Date().toISOString() };
  try {
    const ids = run(['ps', '-aq', '--filter', 'label=com.docker.compose.project=clip-local-staging-3f1']).split(/\s+/).filter(Boolean);
    const objects = JSON.parse(run(['inspect', ...ids]));
    sample.containers = objects.map(item => ({ name: item.Name, status: item.State.Status, health: item.State.Health?.Status ?? null, oom: item.State.OOMKilled, exit: item.State.ExitCode, restarts: item.RestartCount, startedAt: item.State.StartedAt }));
    sample.resources = run(['stats', '--no-stream', '--format', '{{.Name}} CPU={{.CPUPerc}} RAM={{.MemUsage}}', ...objects.filter(item => item.State.Running).map(item => item.Name.slice(1))]).split('\n');
    sample.engineAvailable = true;
  } catch { sample.engineAvailable = false; }
  sample.httpsStatus = await httpsProbe();
  sample.mailStatus = await fetch('http://127.0.0.1:18025/api/v1/messages', { signal: AbortSignal.timeout(5000) }).then(response => response.status).catch(() => 0);
  samples.push(sample);
  await writeFile(file, JSON.stringify({ seconds, samples }, null, 2));
  if (Date.now() - started >= seconds * 1000) break;
  await new Promise(resolve => setTimeout(resolve, Math.min(15_000, seconds * 1000 - (Date.now() - started))));
} while (true);
console.log(JSON.stringify({ evidence: file, durationSeconds: Math.round((Date.now() - started) / 1000), samples: samples.length, engineUnavailableSamples: samples.filter(sample => !sample.engineAvailable).length, oomSamples: samples.filter(sample => sample.containers?.some(item => item.oom)).length, httpsFailedSamples: samples.filter(sample => sample.httpsStatus !== 200).length, mailFailedSamples: samples.filter(sample => sample.mailStatus !== 200).length }));
