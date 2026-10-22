import { createHash } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { z } from 'zod';
export * from './candidate-generation.js';
export * from './semantic-ranking.js';
export * from './final-selection.js';
export * from './transcription-recovery.js';

export interface TranscriptionCapabilities { wordTimestamps: boolean; languageDetection: boolean; supportedAudioTypes: readonly string[]; maxDurationSeconds?: number; }
export interface ProviderWord { text: string; startSeconds: number; endSeconds: number; confidence?: number | undefined; segmentIndex?: number | undefined; }
export interface ProviderSegment { text: string; startSeconds: number; endSeconds: number; confidence?: number | undefined; providerId?: string | undefined; }
export interface ProviderTranscript { language?: string | undefined; text?: string | undefined; words: ProviderWord[]; segments: ProviderSegment[]; providerVersion?: string | undefined; }
export interface TranscriptionProvider { readonly id: string; readonly model: string; capabilities(): TranscriptionCapabilities; transcribe(input: { audioPath: string; contentType: string; durationMs: number }, signal?: AbortSignal): Promise<ProviderTranscript>; }
export class TranscriptionError extends Error { constructor(readonly code: 'PROVIDER_UNAVAILABLE'|'PROVIDER_TIMEOUT'|'PROVIDER_RATE_LIMITED'|'PROVIDER_RESPONSE_INVALID'|'TRANSCRIPTION_FAILED', message: string) { super(message); this.name = 'TranscriptionError'; } }
export interface NormalizedTranscript { language: string; canonicalText: string; words: Array<{ index: number; segmentIndex: number | null; text: string; startMs: number; endMs: number; confidence: number | null }>; segments: Array<{ index: number; text: string; startMs: number; endMs: number; confidence: number | null; providerId: string | null }>; }
export const NORMALIZATION_VERSION = 'transcript-normalization-v2-targeted-alignment-v1';
const clean = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
export function secondsToMilliseconds(value: number): number { if (!Number.isFinite(value)) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Timestamp is not finite'); return Math.round(value * 1000); }
export function transcriptFingerprint(input: { workspaceId: string; assetId: string; sourceSha256: string; provider: string; model: string; normalizationVersion: string; audioProfile: string }): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}
export function normalizeTranscript(result: ProviderTranscript, durationMs: number): NormalizedTranscript {
  if (!Array.isArray(result.words) || result.words.length === 0) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider did not return genuine word timestamps');
  if (!Array.isArray(result.segments) || result.segments.length === 0) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider did not return segments');
  const tolerance = 500; let priorSegmentStart = -1;
  const segments = result.segments.map((item,index) => { const startMs = secondsToMilliseconds(item.startSeconds), endMs = secondsToMilliseconds(item.endSeconds); const text = clean(item.text); if (!text || startMs < 0 || startMs < priorSegmentStart || endMs <= startMs || endMs > durationMs + tolerance) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider segment timing is invalid'); priorSegmentStart = startMs; return { index, text, startMs, endMs, confidence: validConfidence(item.confidence), providerId: item.providerId ?? null }; });
  let priorWordStart = -1;
  const words = result.words.map((item,index) => { const startMs = secondsToMilliseconds(item.startSeconds), endMs = secondsToMilliseconds(item.endSeconds), text = clean(item.text); if (!text || startMs < 0 || startMs < priorWordStart || endMs <= startMs || endMs > durationMs + tolerance) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider word timing is invalid'); priorWordStart = startMs; const segmentIndex = item.segmentIndex ?? segments.findIndex((segment) => startMs >= segment.startMs && endMs <= segment.endMs + tolerance); if (segmentIndex < 0 || segmentIndex >= segments.length || startMs < segments[segmentIndex]!.startMs || endMs > segments[segmentIndex]!.endMs + tolerance) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider word is not associated with a segment'); return { index, segmentIndex, text, startMs, endMs, confidence: validConfidence(item.confidence) }; });
  return { language: canonicalLanguage(result.language), canonicalText: segments.map((segment) => segment.text).join(' '), words, segments };
}
function validConfidence(value: number | undefined): number | null { if (value === undefined) return null; if (!Number.isFinite(value) || value < 0 || value > 1) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Confidence is invalid'); return value; }
function canonicalLanguage(value: string | undefined): string { if (!value) return 'und'; const cleaned = value.trim().replaceAll('_','-'); return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(cleaned) ? cleaned.toLowerCase() : 'und'; }

export class DeterministicTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'deterministic-test'; readonly model = 'fixture-v1';
  private failedOnce = false;
  constructor(private readonly failOnce = false) {}
  capabilities(): TranscriptionCapabilities { return { wordTimestamps: true, languageDetection: true, supportedAudioTypes: ['audio/flac'] }; }
  async transcribe(_input: { audioPath: string; contentType: string; durationMs: number }, signal?: AbortSignal): Promise<ProviderTranscript> { if (signal?.aborted) throw new TranscriptionError('TRANSCRIPTION_FAILED','Transcription cancelled'); if(this.failOnce&&!this.failedOnce){this.failedOnce=true;throw new TranscriptionError('PROVIDER_UNAVAILABLE','Deterministic one-time provider failure');} return { language: 'en', providerVersion: '1', text: "Hello, we're testing AI-powered captions. こんにちは", segments: [{ text: "Hello, we're testing AI-powered captions. こんにちは", startSeconds: 0, endSeconds: 1.8, providerId: 's0' }], words: [
    { text: 'Hello,', startSeconds: 0, endSeconds: .25, segmentIndex: 0 }, { text: "we're", startSeconds: .3, endSeconds: .55, segmentIndex: 0 }, { text: 'testing', startSeconds: .6, endSeconds: .85, segmentIndex: 0 }, { text: 'AI-powered', startSeconds: .9, endSeconds: 1.2, segmentIndex: 0 }, { text: 'captions.', startSeconds: 1.25, endSeconds: 1.5, segmentIndex: 0 }, { text: 'こんにちは', startSeconds: 1.55, endSeconds: 1.8, segmentIndex: 0 }
  ] }; }
}

const whisperWord=z.object({word:z.string(),start:z.number(),end:z.number(),probability:z.number().optional()});
const whisperResponse = z.object({ language: z.string().optional(), text: z.string().optional(), words: z.array(whisperWord), segments: z.array(z.object({ id: z.union([z.string(),z.number()]).optional(), text: z.string(), start: z.number(), end: z.number(), avg_logprob: z.number().optional(),words:z.array(whisperWord).optional() })) });
export function decodeWhisperTranscript(value:unknown,providerVersion?:string):ProviderTranscript{
 const parsed=whisperResponse.safeParse(value);if(!parsed.success)throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider response does not include word timestamps');
 const data=parsed.data,hasNested=data.segments.some(s=>s.words!==undefined);let owners:number[]|undefined;
 if(hasNested){if(data.segments.some(s=>!s.words))throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider segment word lineage is incomplete');const flat=data.segments.flatMap(s=>s.words!);if(flat.length!==data.words.length||flat.some((w,i)=>w.word!==data.words[i]!.word||w.start!==data.words[i]!.start||w.end!==data.words[i]!.end))throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider segment word lineage differs from its word list');owners=data.segments.flatMap((s,i)=>s.words!.map(()=>i));}
 return{language:data.language,text:data.text,providerVersion,segments:data.segments.map(s=>({text:s.text,startSeconds:s.start,endSeconds:s.end,providerId:s.id?.toString()})),words:data.words.map((w,i)=>({text:w.word,startSeconds:w.start,endSeconds:w.end,confidence:w.probability,segmentIndex:owners?.[i]}))};
}
export class WhisperHttpTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'whisper-http'; constructor(readonly model: string, private readonly endpoint: string, private readonly apiKey: string | undefined, private readonly timeoutMs: number) {}
  capabilities(): TranscriptionCapabilities { return { wordTimestamps: true, languageDetection: true, supportedAudioTypes: ['audio/flac'] }; }
  async transcribe(input: { audioPath: string; contentType: string; durationMs: number }, signal?: AbortSignal): Promise<ProviderTranscript> {
    const body = new FormData(); body.set('model',this.model); body.set('response_format','verbose_json'); body.set('timestamp_granularities[]','word'); body.set('file',await openAsBlob(input.audioPath,{ type: input.contentType }),'audio.flac');
    const combined = signal ? AbortSignal.any([signal,AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs); let response: Response;
    try { response = await fetch(this.endpoint,{ method:'POST',headers:this.apiKey ? { authorization:`Bearer ${this.apiKey}` } : {},body,signal:combined }); } catch { if (combined.aborted) throw new TranscriptionError('PROVIDER_TIMEOUT','Transcription provider timed out'); throw new TranscriptionError('PROVIDER_UNAVAILABLE','Transcription provider is unavailable'); }
    if (response.status === 429) throw new TranscriptionError('PROVIDER_RATE_LIMITED','Transcription provider rate limited the request'); if (!response.ok) throw new TranscriptionError('TRANSCRIPTION_FAILED',`Transcription provider returned HTTP ${response.status}`);
    const raw = await response.text(); if (raw.length > 5_000_000) throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider response exceeds the configured bound'); let decoded: unknown; try { decoded=JSON.parse(raw); } catch { throw new TranscriptionError('PROVIDER_RESPONSE_INVALID','Provider returned invalid JSON'); }
    return decodeWhisperTranscript(decoded,response.headers.get('x-model-version') ?? undefined);
  }
}
