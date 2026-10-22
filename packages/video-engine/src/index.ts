import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { z } from 'zod';

const streamSchema = z.object({
  codec_type: z.enum(['video','audio']).or(z.string()), codec_name: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional(),
  display_aspect_ratio: z.string().optional(), avg_frame_rate: z.string().optional(), r_frame_rate: z.string().optional(), pix_fmt: z.string().optional(),
  sample_rate: z.string().optional(), channels: z.number().int().optional(), duration: z.string().optional(), start_time: z.string().optional(),
  tags: z.record(z.string(), z.string()).optional(), side_data_list: z.array(z.object({ rotation: z.number().optional() }).passthrough()).optional()
}).passthrough();
const probeSchema = z.object({
  format: z.object({ format_name: z.string().min(1), duration: z.string(), start_time: z.string().optional(), size: z.string().optional(), bit_rate: z.string().optional() }).passthrough(),
  streams: z.array(streamSchema)
}).passthrough();

export interface MediaProbe {
  containerFormat: string; durationMs: number; bitRate?: number | undefined; sizeBytes: number; videoStreamCount: number; audioStreamCount: number;
  videoCodec: string; audioCodec?: string | undefined; width: number; height: number; displayAspectRatio?: string | undefined; frameRate: string; pixelFormat?: string | undefined;
  sampleRate?: number | undefined; channelCount?: number | undefined; rotationDegrees: number; streamDurationMs?: number | undefined;
  containerStartTimeMs?: number|undefined; videoStartTimeMs?:number|undefined; audioStartTimeMs?:number|undefined; videoDurationMs?:number|undefined; audioDurationMs?:number|undefined;
}
export class MediaValidationError extends Error { constructor(readonly code: string, message: string) { super(message); this.name = 'MediaValidationError'; } }

function finitePositive(value: string | undefined, field: string): number {
  const parsed = Number(value); if (!Number.isFinite(parsed) || parsed <= 0) throw new MediaValidationError('MALFORMED_MEDIA_METADATA', `Invalid ${field}`); return parsed;
}
function rational(value: string): number {
  const [a,b] = value.split('/').map(Number); return b ? a! / b : a!;
}
function optionalMilliseconds(value:string|undefined,field:string):number|undefined{if(value===undefined)return undefined;const parsed=Number(value);if(!Number.isFinite(parsed))throw new MediaValidationError('MALFORMED_MEDIA_METADATA',`Invalid ${field}`);return Math.round(parsed*1000);}
export function parseFfprobeJson(raw: string): MediaProbe {
  let decoded: unknown; try { decoded = JSON.parse(raw); } catch { throw new MediaValidationError('MALFORMED_FFPROBE_OUTPUT', 'FFprobe returned invalid JSON'); }
  const result = probeSchema.safeParse(decoded); if (!result.success) throw new MediaValidationError('MALFORMED_FFPROBE_OUTPUT', 'FFprobe response is missing required fields');
  const video = result.data.streams.find((item) => item.codec_type === 'video');
  if (!video) throw new MediaValidationError('NO_VIDEO_STREAM', 'Uploaded object does not contain a video stream');
  const audio = result.data.streams.find((item) => item.codec_type === 'audio');
  const duration = finitePositive(result.data.format.duration, 'duration');
  const width = video.width ?? 0, height = video.height ?? 0;
  const frameRate = video.avg_frame_rate ?? video.r_frame_rate ?? '0/0';
  if (!Number.isFinite(rational(frameRate)) || rational(frameRate) <= 0) throw new MediaValidationError('INVALID_FRAME_RATE', 'Video frame rate is invalid');
  const rotation = video.side_data_list?.find((item) => item.rotation !== undefined)?.rotation ?? Number(video.tags?.rotate ?? 0);
  return {
    containerFormat: result.data.format.format_name, durationMs: Math.round(duration * 1000), bitRate: result.data.format.bit_rate ? Number(result.data.format.bit_rate) : undefined,
    sizeBytes: Math.round(finitePositive(result.data.format.size, 'size')), videoStreamCount: result.data.streams.filter((item) => item.codec_type === 'video').length,
    audioStreamCount: result.data.streams.filter((item) => item.codec_type === 'audio').length, videoCodec: video.codec_name ?? 'unknown', audioCodec: audio?.codec_name,
    width, height, displayAspectRatio: video.display_aspect_ratio, frameRate, pixelFormat: video.pix_fmt,
    sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : undefined, channelCount: audio?.channels, rotationDegrees: Number.isFinite(rotation) ? rotation : 0,
    streamDurationMs: video.duration ? Math.round(Number(video.duration) * 1000) : undefined,
    containerStartTimeMs:optionalMilliseconds(result.data.format.start_time,'container start time'),
    videoStartTimeMs:optionalMilliseconds(video.start_time,'video start time'),audioStartTimeMs:optionalMilliseconds(audio?.start_time,'audio start time'),
    videoDurationMs:optionalMilliseconds(video.duration,'video duration'),audioDurationMs:optionalMilliseconds(audio?.duration,'audio duration')
  };
}
export function validateMedia(probe: MediaProbe, limits: { maxDurationSeconds: number; maxBytes: number }): void {
  if (probe.durationMs <= 0 || probe.durationMs > limits.maxDurationSeconds * 1000) throw new MediaValidationError('DURATION_NOT_ALLOWED', 'Video duration is outside configured limits');
  if (probe.sizeBytes <= 0 || probe.sizeBytes > limits.maxBytes) throw new MediaValidationError('MEDIA_SIZE_NOT_ALLOWED', 'Video size is outside configured limits');
  if (probe.width < 16 || probe.height < 16 || probe.width > 16_384 || probe.height > 16_384) throw new MediaValidationError('DIMENSIONS_NOT_ALLOWED', 'Video dimensions are outside supported limits');
}

export interface ProcessRunnerOptions { timeoutMs: number; signal?: AbortSignal | undefined; maxOutputBytes?: number | undefined; }
const activeMediaProcesses = new Set<ChildProcess>();
export function activeMediaProcessCount(): number { return activeMediaProcesses.size; }
export function abortActiveMediaProcesses(): void { for (const child of activeMediaProcesses) { child.kill('SIGTERM'); setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1000).unref(); } }
export async function runProcess(executable: string, args: string[], options: ProcessRunnerOptions): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ['ignore','pipe','pipe'] });
    activeMediaProcesses.add(child);
    const max = options.maxOutputBytes ?? 1_048_576; const out: Buffer[] = [], err: Buffer[] = []; let outSize = 0, errSize = 0; let settled = false;
    const append = (parts: Buffer[], chunk: Buffer, size: number) => { if (size < max) parts.push(chunk.subarray(0, Math.max(0, max - size))); };
    child.stdout.on('data', (chunk: Buffer) => { append(out, chunk, outSize); outSize += chunk.length; if (outSize > max) child.kill(); });
    child.stderr.on('data', (chunk: Buffer) => { append(err, chunk, errSize); errSize += chunk.length; });
    const terminate = () => { child.kill('SIGTERM'); setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1000).unref(); };
    const timer = setTimeout(terminate, options.timeoutMs); const aborted = () => terminate(); options.signal?.addEventListener('abort', aborted, { once: true });
    child.on('error', (error) => { activeMediaProcesses.delete(child); if (settled) return; settled = true; clearTimeout(timer); reject(error); });
    child.on('close', (code) => { activeMediaProcesses.delete(child); if (settled) return; settled = true; clearTimeout(timer); options.signal?.removeEventListener('abort', aborted); const stdout = Buffer.concat(out).toString('utf8'); const stderr = Buffer.concat(err).toString('utf8'); if (code === 0 && outSize <= max) resolve({ stdout, stderr }); else reject(new Error(`Media process exited with code ${code}: ${stderr.slice(-4000)}`)); });
  });
}
export async function assertMediaTools(ffmpegPath: string, ffprobePath: string, timeoutMs = 10_000): Promise<void> {
  await runProcess(ffmpegPath, ['-version'], { timeoutMs }); await runProcess(ffprobePath, ['-version'], { timeoutMs });
}

export const FINAL_COMPOSITION_VERSION='final-composition-v1';
export const FINAL_RENDER_PROFILE_VERSION='vertical-social-1080x1920-v1';
export const CROP_INTERPOLATION_VERSION='piecewise-linear-even-v1';
export const CAPTION_STYLE_VERSION='safe-bottom-ass-v1';
export function finalCompositionFingerprint(input:{renderedClipId:string;renderedClipSha256:string;captionSetId:string;captionFingerprint:string;captionSha256:string;reframePlanSetId:string;reframeFingerprint:string;profile:FinalCompositionProfile}):string{return createHash('sha256').update(JSON.stringify({version:FINAL_COMPOSITION_VERSION,renderProfileVersion:FINAL_RENDER_PROFILE_VERSION,cropInterpolationVersion:CROP_INTERPOLATION_VERSION,captionStyleVersion:CAPTION_STYLE_VERSION,...input})).digest('hex');}
export interface CompositionKeyframe{timestampMs:number;cropX:number;cropY:number;cropWidth:number;cropHeight:number;}
export interface CompositionCue{sequence:number;startMs:number;endMs:number;text:string;}
export interface FinalCompositionProfile{width:1080;height:1920;videoCodec:'libx264';crf:number;preset:'fast'|'medium';pixelFormat:'yuv420p';audioCodec:'aac';audioBitrate:string;audioSampleRate:48000;durationToleranceMs:number;maxOutputBytes:number;fontName:string;fontSize:number;maxLineCharacters:number;}
export function interpolateCompositionCrop(keyframes:readonly CompositionKeyframe[],timestampMs:number,sourceWidth:number,sourceHeight:number):CompositionKeyframe{
  if(!keyframes.length)throw new MediaValidationError('COMPOSITION_INPUT_INVALID','Reframe plan has no keyframes');
  const sorted=[...keyframes].sort((a,b)=>a.timestampMs-b.timestampMs),first=sorted[0]!,last=sorted.at(-1)!;
  let value=first;
  if(timestampMs>=last.timestampMs)value=last;else if(timestampMs>first.timestampMs){for(let index=1;index<sorted.length;index++){const right=sorted[index]!,left=sorted[index-1]!;if(timestampMs<=right.timestampMs){const ratio=(timestampMs-left.timestampMs)/(right.timestampMs-left.timestampMs);value={timestampMs,cropX:left.cropX+(right.cropX-left.cropX)*ratio,cropY:left.cropY+(right.cropY-left.cropY)*ratio,cropWidth:left.cropWidth+(right.cropWidth-left.cropWidth)*ratio,cropHeight:left.cropHeight+(right.cropHeight-left.cropHeight)*ratio};break;}}}
  const even=(n:number)=>Math.round(n/2)*2,width=Math.max(2,Math.min(sourceWidth,even(value.cropWidth))),height=Math.max(2,Math.min(sourceHeight,even(value.cropHeight)));
  return{timestampMs,cropX:Math.max(0,Math.min(sourceWidth-width,even(value.cropX))),cropY:Math.max(0,Math.min(sourceHeight-height,even(value.cropY))),cropWidth:width,cropHeight:height};
}
function piecewiseExpression(keyframes:readonly CompositionKeyframe[],field:'cropX'|'cropY',maximum:number,size:number):string{
  const points=[...keyframes].sort((a,b)=>a.timestampMs-b.timestampMs),clamp=(body:string)=>`max(0,min(${maximum-size},2*round((${body})/2)))`;
  let expression=String(points.at(-1)![field]);
  for(let index=points.length-1;index>0;index--){const left=points[index-1]!,right=points[index]!,seconds=(right.timestampMs-left.timestampMs)/1000,start=left.timestampMs/1000,linear=`${left[field]}+(${right[field]-left[field]})*(t-${start.toFixed(6)})/${seconds.toFixed(6)}`;expression=`if(lt(t,${(right.timestampMs/1000).toFixed(6)}),${linear},${expression})`;}
  expression=`if(lt(t,${(points[0]!.timestampMs/1000).toFixed(6)}),${points[0]![field]},${expression})`;
  return clamp(expression).replaceAll(',','\\,');
}
function assTime(milliseconds:number):string{const centiseconds=Math.max(0,Math.round(milliseconds/10)),hours=Math.floor(centiseconds/360000),minutes=Math.floor(centiseconds%360000/6000),seconds=Math.floor(centiseconds%6000/100),fraction=centiseconds%100;return`${hours}:${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}.${String(fraction).padStart(2,'0')}`;}
function wrapAssText(input:string,max:number):string{const escaped=input.normalize('NFC').replaceAll('\\','\\\\').replaceAll('{','\\{').replaceAll('}','\\}').replace(/\s+/g,' ').trim(),words=escaped.split(' '),lines:string[]=[];let line='';for(const word of words){const chunks:Array<string>=[];for(let offset=0;offset<Array.from(word).length;offset+=max)chunks.push(Array.from(word).slice(offset,offset+max).join(''));for(const chunk of chunks){if(!line)line=chunk;else if(Array.from(`${line} ${chunk}`).length<=max)line+=` ${chunk}`;else{lines.push(line);line=chunk;}}}if(line)lines.push(line);return lines.join('\\N');}
export function serializeAssCaptions(cues:readonly CompositionCue[],profile:FinalCompositionProfile):string{
  const header=`[Script Info]\nScriptType: v4.00+\nPlayResX: ${profile.width}\nPlayResY: ${profile.height}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,${profile.fontName},${profile.fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,96,96,300,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  return header+cues.map(c=>`Dialogue: 0,${assTime(c.startMs)},${assTime(c.endMs)},Default,,0,0,0,,${wrapAssText(c.text,profile.maxLineCharacters)}`).join('\n')+(cues.length?'\n':'');
}
function filterPath(path:string):string{return path.replaceAll('\\','/').replace(':','\\:').replaceAll("'","\\'");}
export function buildFinalCompositionArgs(input:string,assPath:string,output:string,hasAudio:boolean,sourceWidth:number,sourceHeight:number,keyframes:readonly CompositionKeyframe[],profile:FinalCompositionProfile):string[]{
  if(!keyframes.length)throw new MediaValidationError('COMPOSITION_INPUT_INVALID','Reframe plan has no keyframes');const crop=keyframes[0]!;
  if(keyframes.some(k=>k.cropWidth!==crop.cropWidth||k.cropHeight!==crop.cropHeight))throw new MediaValidationError('COMPOSITION_INPUT_INVALID','Dynamic crop dimensions must remain constant');
  const x=piecewiseExpression(keyframes,'cropX',sourceWidth,crop.cropWidth),y=piecewiseExpression(keyframes,'cropY',sourceHeight,crop.cropHeight),video=`[0:v:0]setpts=PTS-STARTPTS,crop=w=${crop.cropWidth}:h=${crop.cropHeight}:x='${x}':y='${y}',scale=${profile.width}:${profile.height}:flags=lanczos,setsar=1,subtitles=filename='${filterPath(assPath)}'[v]`;
  return['-nostdin','-y','-v','error','-i',input,'-filter_complex',video,'-map','[v]',...(hasAudio?['-map','0:a:0?']:[]),'-c:v',profile.videoCodec,'-preset',profile.preset,'-crf',String(profile.crf),'-pix_fmt',profile.pixelFormat,...(hasAudio?['-c:a',profile.audioCodec,'-b:a',profile.audioBitrate,'-ar',String(profile.audioSampleRate)]:['-an']),'-map_metadata','-1','-map_chapters','-1','-movflags','+faststart','-fs',String(profile.maxOutputBytes),output];
}
export function validateFinalComposition(probe:MediaProbe,expectedDurationMs:number,hasAudio:boolean,profile:FinalCompositionProfile):void{
  if(!probe.containerFormat.split(',').some(value=>value==='mov'||value==='mp4')||probe.videoStreamCount!==1||probe.videoCodec!=='h264'||probe.pixelFormat!==profile.pixelFormat)throw new MediaValidationError('FINAL_OUTPUT_INVALID','Final video stream is not canonical H.264 MP4');
  if(probe.width!==profile.width||probe.height!==profile.height)throw new MediaValidationError('FINAL_OUTPUT_INVALID','Final video dimensions are not 1080x1920');
  if(hasAudio?(probe.audioStreamCount!==1||probe.audioCodec!=='aac'):probe.audioStreamCount!==0)throw new MediaValidationError('FINAL_OUTPUT_INVALID','Final audio presence or codec differs from the source contract');
  if(Math.abs(probe.durationMs-expectedDurationMs)>profile.durationToleranceMs)throw new MediaValidationError('FINAL_DURATION_MISMATCH','Final duration is outside tolerance');
  if(probe.sizeBytes<=0||probe.sizeBytes>profile.maxOutputBytes)throw new MediaValidationError('FINAL_OUTPUT_INVALID','Final video size is outside limits');
}
export function projectEditCropPlan(keyframes:readonly CompositionKeyframe[],trimStartMs:number,trimEndMs:number,sourceWidth:number,sourceHeight:number):CompositionKeyframe[]{
  if(trimStartMs<0||trimEndMs<=trimStartMs)throw new MediaValidationError('EDIT_RANGE_INVALID','Edit trim range is invalid');
  const selected=[interpolateCompositionCrop(keyframes,trimStartMs,sourceWidth,sourceHeight),...keyframes.filter(frame=>frame.timestampMs>trimStartMs&&frame.timestampMs<trimEndMs),interpolateCompositionCrop(keyframes,trimEndMs,sourceWidth,sourceHeight)];
  return selected.map(frame=>({...frame,timestampMs:frame.timestampMs-trimStartMs}));
}
export function manualStaticEditCrop(centerX:number,centerY:number,sourceWidth:number,sourceHeight:number,durationMs:number,targetWidth=9,targetHeight=16):CompositionKeyframe[]{
  if(!Number.isFinite(centerX)||!Number.isFinite(centerY)||centerX<0||centerX>1||centerY<0||centerY>1||durationMs<=0)throw new MediaValidationError('EDIT_CROP_INVALID','Manual crop inputs are invalid');
  const even=(value:number)=>Math.max(2,Math.floor(value/2)*2);let width:number,height:number;
  if(sourceWidth/sourceHeight>targetWidth/targetHeight){height=even(sourceHeight);width=even(height*targetWidth/targetHeight);}else{width=even(sourceWidth);height=even(width*targetHeight/targetWidth);}
  const x=even(Math.max(0,Math.min(sourceWidth-width,centerX*sourceWidth-width/2))),y=even(Math.max(0,Math.min(sourceHeight-height,centerY*sourceHeight-height/2))),frame={cropX:x,cropY:y,cropWidth:width,cropHeight:height};
  return[{timestampMs:0,...frame},{timestampMs:durationMs,...frame}];
}
export function buildClipEditRenderArgs(input:string,assPath:string|undefined,output:string,trimStartMs:number,trimEndMs:number,hasAudio:boolean,sourceWidth:number,sourceHeight:number,keyframes:readonly CompositionKeyframe[],profile:FinalCompositionProfile):string[]{
  if(!keyframes.length||trimStartMs<0||trimEndMs<=trimStartMs)throw new MediaValidationError('EDIT_INPUT_INVALID','Edit render inputs are invalid');const crop=keyframes[0]!;
  if(keyframes.some(frame=>frame.cropWidth!==crop.cropWidth||frame.cropHeight!==crop.cropHeight))throw new MediaValidationError('EDIT_INPUT_INVALID','Dynamic crop dimensions must remain constant');
  const start=(trimStartMs/1000).toFixed(3),end=(trimEndMs/1000).toFixed(3),x=piecewiseExpression(keyframes,'cropX',sourceWidth,crop.cropWidth),y=piecewiseExpression(keyframes,'cropY',sourceHeight,crop.cropHeight),subtitles=assPath?`,subtitles=filename='${filterPath(assPath)}'`:'';
  const video=`[0:v:0]trim=start=${start}:end=${end},setpts=PTS-STARTPTS,crop=w=${crop.cropWidth}:h=${crop.cropHeight}:x='${x}':y='${y}',scale=${profile.width}:${profile.height}:flags=lanczos,setsar=1${subtitles}[v]`,audio=hasAudio?`;[0:a:0]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,aresample=${profile.audioSampleRate}:async=1:first_pts=0[a]`:'';
  return['-nostdin','-y','-v','error','-i',input,'-filter_complex',video+audio,'-map','[v]',...(hasAudio?['-map','[a]']:[]),'-c:v',profile.videoCodec,'-preset',profile.preset,'-crf',String(profile.crf),'-pix_fmt',profile.pixelFormat,...(hasAudio?['-c:a',profile.audioCodec,'-b:a',profile.audioBitrate,'-ar',String(profile.audioSampleRate)]:['-an']),'-map_metadata','-1','-map_chapters','-1','-movflags','+faststart','-fs',String(profile.maxOutputBytes),output];
}
export async function probeMedia(ffprobePath: string, input: string, timeoutMs: number, signal?: AbortSignal): Promise<MediaProbe> {
  let stdout: string;
  try { ({ stdout } = await runProcess(ffprobePath, ['-v','error','-print_format','json','-show_format','-show_streams','-protocol_whitelist','file,pipe',input], { timeoutMs, signal })); }
  catch (error) { throw new MediaValidationError('UNREADABLE_MEDIA', `FFprobe could not inspect the uploaded media: ${error instanceof Error ? error.message.slice(-500) : 'unknown error'}`); }
  return parseFfprobeJson(stdout);
}
export async function generateProxy(ffmpegPath: string, input: string, output: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  await runProcess(ffmpegPath, ['-nostdin','-y','-v','error','-i',input,'-map','0:v:0','-map','0:a:0?','-vf',"scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",'-c:v','libx264','-preset','veryfast','-crf','28','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart',output], { timeoutMs, signal, maxOutputBytes: 262_144 });
}
export async function generateThumbnail(ffmpegPath: string, input: string, output: string, timestampSeconds: number, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  await runProcess(ffmpegPath, ['-nostdin','-y','-v','error','-ss',timestampSeconds.toFixed(3),'-i',input,'-frames:v','1','-vf','scale=w=640:h=-2:force_original_aspect_ratio=decrease','-q:v','3',output], { timeoutMs, signal, maxOutputBytes: 262_144 });
}
export interface ExtractedAnalysisFrame { timestampMs:number; path:string; }
export async function extractAnalysisFrames(ffmpegPath:string,input:string,outputPattern:string,durationMs:number,sampleIntervalMs:number,maxFrames:number,timeoutMs:number,signal?:AbortSignal):Promise<ExtractedAnalysisFrame[]>{
  const count=Math.min(maxFrames,Math.max(1,Math.ceil(durationMs/sampleIntervalMs)));
  const fps=(1000/sampleIntervalMs).toFixed(8);
  const scale="scale=w='trunc(min(320/iw,240/ih)*iw/2)*2':h='trunc(min(320/iw,240/ih)*ih/2)*2'";
  const filter=`fps=fps=${fps}:start_time=0,${scale},pad=320:240:(ow-iw)/2:(oh-ih)/2:black`;
  await runProcess(ffmpegPath,['-nostdin','-y','-v','error','-i',input,'-map','0:v:0','-vf',filter,'-frames:v',String(count),'-c:v','ppm','-start_number','0',outputPattern],{timeoutMs,signal,maxOutputBytes:262_144});
  return Array.from({length:count},(_,index)=>({timestampMs:Math.min(durationMs-1,index*sampleIntervalMs),path:outputPattern.replace('%05d',String(index).padStart(5,'0'))}));
}
export async function extractTranscriptionAudio(ffmpegPath: string, input: string, output: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  await runProcess(ffmpegPath, ['-nostdin','-y','-v','error','-i',input,'-map','0:a:0','-vn','-ac','1','-ar','16000','-c:a','flac','-compression_level','8',output], { timeoutMs, signal, maxOutputBytes: 262_144 });
}

export const CLIP_RENDER_VERSION='final-clip-render-v1';
export const CLIP_RENDER_PROFILE_VERSION='clip-render-profile-v1';
export const CLIP_EXTRACTION_VERSION='accurate-filter-trim-v1';
export interface ClipRenderProfile{videoCodec:'libx264';crf:number;preset:'ultrafast'|'superfast'|'veryfast'|'faster'|'fast'|'medium'|'slow';pixelFormat:'yuv420p';audioCodec:'aac';audioBitrate:string;audioSampleRate:number;maxDimension:number;durationToleranceMs:number;maxOutputBytes:number;}
export function clipRenderFingerprint(selectionFingerprint:string,sourceSha256:string,profile:ClipRenderProfile):string{return createHash('sha256').update(JSON.stringify({selectionFingerprint,sourceSha256,renderVersion:CLIP_RENDER_VERSION,profileVersion:CLIP_RENDER_PROFILE_VERSION,extractionVersion:CLIP_EXTRACTION_VERSION,profile})).digest('hex');}
export function buildClipRenderArgs(input:string,output:string,startMs:number,endMs:number,hasAudio:boolean,profile:ClipRenderProfile):string[]{
  if(!Number.isInteger(startMs)||!Number.isInteger(endMs)||startMs<0||endMs<=startMs)throw new MediaValidationError('INVALID_CLIP_RANGE','Clip range must be positive and ordered');
  const start=(startMs/1000).toFixed(3),end=(endMs/1000).toFixed(3);
  const scale=`scale=w='min(${profile.maxDimension},iw)':h='min(${profile.maxDimension},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
  const filters=hasAudio?`[0:v:0]setpts=PTS-STARTPTS,trim=start=${start}:end=${end},setpts=PTS-STARTPTS,${scale},setsar=1[v];[0:a:0]asetpts=PTS-STARTPTS,atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,aresample=${profile.audioSampleRate}:async=1:first_pts=0[a]`:`[0:v:0]setpts=PTS-STARTPTS,trim=start=${start}:end=${end},setpts=PTS-STARTPTS,${scale},setsar=1[v]`;
  return ['-nostdin','-y','-v','error','-i',input,'-filter_complex',filters,'-map','[v]',...(hasAudio?['-map','[a]']:[]),'-c:v',profile.videoCodec,'-preset',profile.preset,'-crf',String(profile.crf),'-pix_fmt',profile.pixelFormat,...(hasAudio?['-c:a',profile.audioCodec,'-b:a',profile.audioBitrate,'-ar',String(profile.audioSampleRate)]:['-an']),'-map_metadata','-1','-map_chapters','-1','-movflags','+faststart','-fs',String(profile.maxOutputBytes),output];
}
export async function renderClip(ffmpegPath:string,input:string,output:string,startMs:number,endMs:number,hasAudio:boolean,profile:ClipRenderProfile,timeoutMs:number,signal?:AbortSignal):Promise<void>{await runProcess(ffmpegPath,buildClipRenderArgs(input,output,startMs,endMs,hasAudio,profile),{timeoutMs,signal,maxOutputBytes:262_144});}
export function validateRenderedClip(probe:MediaProbe,requestedDurationMs:number,profile:ClipRenderProfile):void{
  if(!probe.containerFormat.split(',').some(value=>value==='mov'||value==='mp4'))throw new MediaValidationError('RENDER_OUTPUT_INVALID','Rendered clip is not MP4');
  if(probe.videoStreamCount!==1||probe.videoCodec!=='h264'||probe.pixelFormat!==profile.pixelFormat)throw new MediaValidationError('RENDER_OUTPUT_INVALID','Rendered clip video stream does not match the canonical profile');
  if(probe.audioStreamCount>1||(probe.audioStreamCount===1&&probe.audioCodec!=='aac'))throw new MediaValidationError('RENDER_OUTPUT_INVALID','Rendered clip audio stream does not match the canonical profile');
  if(probe.width<2||probe.height<2||probe.width%2!==0||probe.height%2!==0||probe.width>profile.maxDimension||probe.height>profile.maxDimension)throw new MediaValidationError('RENDER_OUTPUT_INVALID','Rendered clip dimensions are invalid');
  if(Math.abs(probe.durationMs-requestedDurationMs)>profile.durationToleranceMs)throw new MediaValidationError('RENDER_DURATION_MISMATCH','Rendered duration is outside tolerance');
  for(const start of [probe.containerStartTimeMs,probe.videoStartTimeMs,probe.audioStartTimeMs])if(start!==undefined&&(!Number.isFinite(start)||Math.abs(start)>profile.durationToleranceMs))throw new MediaValidationError('RENDER_TIMESTAMP_INVALID','Rendered clip does not have a sane zero-based timeline');
  if(probe.audioStreamCount===1&&probe.videoDurationMs!==undefined&&probe.audioDurationMs!==undefined&&Math.abs(probe.videoDurationMs-probe.audioDurationMs)>profile.durationToleranceMs*2)throw new MediaValidationError('RENDER_AV_MISMATCH','Rendered audio and video durations are misaligned');
  if(probe.sizeBytes<=0||probe.sizeBytes>profile.maxOutputBytes)throw new MediaValidationError('RENDER_OUTPUT_SIZE_INVALID','Rendered clip size is outside limits');
}
