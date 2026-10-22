import { describe,expect,it } from 'vitest';
import { DeterministicTranscriptionProvider,normalizeTranscript,secondsToMilliseconds,transcriptFingerprint,TranscriptionError } from '@clip/ai-engine';
import { canTransitionTranscript } from '@clip/shared';

const valid={language:'EN_us',segments:[{text:" Hello, we're testing AI-powered captions. こんにちは ",startSeconds:0,endSeconds:2}],words:[{text:'Hello,',startSeconds:0,endSeconds:.2,segmentIndex:0},{text:"we're",startSeconds:.3,endSeconds:.5,segmentIndex:0},{text:'AI-powered',startSeconds:.6,endSeconds:1,segmentIndex:0},{text:'こんにちは',startSeconds:1.1,endSeconds:1.6,segmentIndex:0}]};
describe('transcription domain',()=>{
  it('accepts long segmented speech and bounded provider jitter without fabricating alignment',()=>{
    const segments=Array.from({length:60},(_,i)=>({text:'Real segment.',startSeconds:i*10,endSeconds:i*10+9.9}));
    const words=segments.map((s,i)=>({text:'Real',startSeconds:s.startSeconds+.0004,endSeconds:s.startSeconds+.0014,segmentIndex:i}));
    const result=normalizeTranscript({segments,words},600000);
    expect(result.words).toHaveLength(60);expect(result.words[0]).toMatchObject({startMs:0,endMs:1});
    expect(normalizeTranscript({segments:[{text:'boundary',startSeconds:0,endSeconds:2.499}],words:[{text:'boundary',startSeconds:1.9,endSeconds:2.499}]},2000).words[0]!.endMs).toBe(2499);
  });
  it('rejects raw zero durations and sub-millisecond intervals that collapse after rounding',()=>{
    for(const [startSeconds,endSeconds]of[[19.56,19.56],[.0001,.0004]])expect(()=>normalizeTranscript({segments:[{text:'First',startSeconds:0,endSeconds:30}],words:[{text:'First',startSeconds:startSeconds!,endSeconds:endSeconds!}]},30000)).toThrow('word timing is invalid');
  });
  it('uses explicit lifecycle transitions',()=>{expect(canTransitionTranscript('BUILDING','READY')).toBe(true);expect(canTransitionTranscript('READY','BUILDING')).toBe(false);});
  it('fingerprints exact source and configuration deterministically',()=>{const input={workspaceId:'w',assetId:'a',sourceSha256:'h',provider:'p',model:'m',normalizationVersion:'n',audioProfile:'flac'};expect(transcriptFingerprint(input)).toBe(transcriptFingerprint(input));expect(transcriptFingerprint({...input,model:'m2'})).not.toBe(transcriptFingerprint(input));});
  it('rounds seconds to integer milliseconds and rejects nonfinite time',()=>{expect(secondsToMilliseconds(1.2345)).toBe(1235);expect(()=>secondsToMilliseconds(Number.NaN)).toThrow(TranscriptionError);});
  it('preserves Unicode, apostrophes, hyphens, and punctuation',()=>{const value=normalizeTranscript(valid,2000);expect(value.language).toBe('en-us');expect(value.canonicalText).toBe("Hello, we're testing AI-powered captions. こんにちは");expect(value.words.map(w=>w.text)).toEqual(['Hello,',"we're",'AI-powered','こんにちは']);});
  it('rejects segment-only results rather than fabricating words',()=>{expect(()=>normalizeTranscript({...valid,words:[]},2000)).toThrow('genuine word timestamps');});
  it('rejects negative, reversed, unordered, and far-out timing',()=>{expect(()=>normalizeTranscript({...valid,words:[{text:'x',startSeconds:-1,endSeconds:0,segmentIndex:0}]},2000)).toThrow();expect(()=>normalizeTranscript({...valid,words:[{text:'x',startSeconds:1.4,endSeconds:1.2,segmentIndex:0}]},2000)).toThrow();expect(()=>normalizeTranscript({...valid,words:[{text:'x',startSeconds:10,endSeconds:11,segmentIndex:0}]},2000)).toThrow();});
  it('supports bounded test-only fail-once injection and then returns canonical fixture timing',async()=>{const provider=new DeterministicTranscriptionProvider(true),input={audioPath:'unused.flac',contentType:'audio/flac',durationMs:6000};await expect(provider.transcribe(input)).rejects.toMatchObject({code:'PROVIDER_UNAVAILABLE'});await expect(provider.transcribe(input)).resolves.toMatchObject({language:'en',providerVersion:'1'});});
});
