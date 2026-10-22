import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const base = '.deploy-test-3f1';
const evidence = JSON.parse(await readFile(`${base}/real-ai-evidence.json`, 'utf8'));
const result = JSON.parse(await readFile(`${base}/real-ai-result.json`, 'utf8'));
const resources = JSON.parse(await readFile(`${base}/real-ai-resources.json`, 'utf8'));
const source = 'tests/e2e/.generated/real-ai-short.mp4';
const bytes = await readFile(source), sha256 = createHash('sha256').update(bytes).digest('hex');
if (sha256 !== evidence.transcript.sourceSha256) throw new Error('Source/transcript integrity mismatch');
const probe = path => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' }));
const metadata = probe(source), sourceSeconds = Number(metadata.format.duration);
const jobs = evidence.jobs.map(job => ({ type: job.type, status: job.status, elapsedMs: job.completedAt && job.startedAt ? new Date(job.completedAt) - new Date(job.startedAt) : null, attempts: job.attempts }));
const selections = evidence.selection.selections.map(s => ({ startMs: s.finalStartMs, endMs: s.finalEndMs, reason: s.boundaryAdjustmentReason, text: s.text }));
const overlaps = [];
for (let i = 0; i < selections.length; i++) for (let j = i + 1; j < selections.length; j++) {
  const a = selections[i], b = selections[j], intersection = Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
  overlaps.push(intersection / (Math.max(a.endMs, b.endMs) - Math.min(a.startMs, b.startMs)));
}
const outputs = result.paths.map(path => { const p = probe(path), video = p.streams.find(s => s.codec_type === 'video'), audio = p.streams.find(s => s.codec_type === 'audio'); return { path, bytes: Number(p.format.size), duration: Number(p.format.duration), video, audio, streamStartDeltaSeconds: Math.abs(Number(video.start_time ?? 0) - Number(audio?.start_time ?? 0)) }; });
const gpuSamples = resources.filter(r => r.gpu).map(r => Number(r.gpu.split(',')[0]));
const transcriptionJob = jobs.find(j => j.type === 'TRANSCRIPTION');
const analysis = { source: { sha256, bytes: bytes.length, durationSeconds: sourceSeconds, streams: metadata.streams }, transcript: { model: evidence.transcript.model, language: evidence.transcript.language, words: evidence.transcript.wordCount, segments: evidence.transcript.segmentCount, providerDurationMs: evidence.transcript.providerDurationMs, jobRealTimeFactor: transcriptionJob?.elapsedMs / 1000 / sourceSeconds, text: evidence.transcript.canonicalText }, ranking: { model: evidence.ranking.model, evaluated: evidence.ranking.evaluatedCount, requests: evidence.ranking.providerRequestCount, providerMs: evidence.ranking.providerDurationMs, globalRerankCompleted: evidence.ranking.globalRerankCompleted }, selection: { requests: evidence.selection.providerRequestCount, providerMs: evidence.selection.providerDurationMs, selections, overlapIoU: overlaps }, jobs, outputs, balance: evidence.balance, reservations: evidence.reservations.map(r => ({ status: r.status, units: r.units })), ledger: evidence.ledger.map(r => ({ sourceId: r.sourceId, units: r.units })), reframe: evidence.reframes, sampledGpuPeakMiB: Math.max(...gpuSamples), sampleCount: resources.length, observationElapsedMs: result.elapsedMs, workflowElapsedMs: new Date(evidence.run.completedAt) - new Date(evidence.run.startedAt), samplingScope: 'Current browser verification invocation; a resumed invocation excludes earlier inference. Not a guaranteed whole-workflow peak.' };
await writeFile(`${base}/real-ai-analysis.json`, JSON.stringify(analysis, null, 2));
console.log(JSON.stringify({ sourceSeconds, sourceBytes: bytes.length, sourceSha256: sha256, transcriptionWords: analysis.transcript.words, transcriptionJobRealTimeFactor: analysis.transcript.jobRealTimeFactor, rankingMs: analysis.ranking.providerMs, selectionMs: analysis.selection.providerMs, selections, outputs: outputs.map(o => ({ path: o.path, bytes: o.bytes, duration: o.duration, streamStartDeltaSeconds: o.streamStartDeltaSeconds })), balance: analysis.balance, sampledGpuPeakMiB: analysis.sampledGpuPeakMiB, samplingScope: analysis.samplingScope, workflowElapsedMs: analysis.workflowElapsedMs }, null, 2));
