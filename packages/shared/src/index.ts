import { createHash } from 'node:crypto';
import { z } from 'zod';
export * from './account-actions.js';
export * from './url-import.js';
export * from './media-url-providers.js';
export * from './billing-plans.js';

export const syntheticInputSchema = z.object({
  message: z.string().trim().min(1).max(200),
  repeat: z.number().int().min(1).max(100),
  failOnce: z.boolean().optional().default(false)
}).strict();
export type SyntheticInput = z.infer<typeof syntheticInputSchema>;

export interface SyntheticResult {
  normalizedMessage: string;
  repeat: number;
  output: string[];
}

export function processSynthetic(input: SyntheticInput): SyntheticResult {
  const parsed = syntheticInputSchema.parse(input);
  const normalizedMessage = parsed.message.normalize('NFC').trim().toLowerCase();
  return { normalizedMessage, repeat: parsed.repeat, output: Array.from({ length: parsed.repeat }, () => normalizedMessage) };
}

export const jobStatuses = ['CREATED','QUEUED','RUNNING','CANCEL_REQUESTED','SUCCEEDED','FAILED','CANCELLED'] as const;
export type JobStatusValue = typeof jobStatuses[number];
const transitions: Readonly<Record<JobStatusValue, readonly JobStatusValue[]>> = {
  CREATED: ['QUEUED', 'CANCELLED'],
  QUEUED: ['RUNNING', 'CANCELLED'],
  RUNNING: ['CANCEL_REQUESTED', 'SUCCEEDED', 'FAILED'],
  CANCEL_REQUESTED: ['CANCELLED'],
  SUCCEEDED: [],
  FAILED: ['QUEUED'],
  CANCELLED: []
};
export function canTransition(from: JobStatusValue, to: JobStatusValue): boolean { return transitions[from].includes(to); }
export function assertTransition(from: JobStatusValue, to: JobStatusValue): void {
  if (!canTransition(from, to)) throw new DomainError('INVALID_JOB_TRANSITION', `Cannot transition job from ${from} to ${to}`);
}

export const writeRoles = ['OWNER','ADMIN','EDITOR'] as const;
export function canOperateJob(role: string): boolean { return writeRoles.includes(role as typeof writeRoles[number]); }

export class DomainError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400, public readonly details?: Record<string, unknown>) { super(message); this.name = 'DomainError'; }
}

export const queueMessageSchema = z.discriminatedUnion('jobType', [
  z.object({deliveryId:z.uuid(),userId:z.uuid(),jobType:z.literal('EMAIL_DELIVERY')}).strict(),
  z.object({notificationId:z.uuid(),userId:z.uuid(),jobType:z.literal('SECURITY_NOTIFICATION')}).strict(),
  z.object({ jobId: z.uuid(), workspaceId: z.uuid(), jobType: z.literal('SYNTHETIC_PIPELINE') }).strict(),
  z.object({ jobId: z.uuid(), workspaceId: z.uuid(), assetId: z.uuid(), jobType: z.literal('MEDIA_INGESTION') }).strict()
  ,z.object({ jobId:z.uuid(),workspaceId:z.uuid(),importId:z.uuid(),jobType:z.literal('MEDIA_URL_IMPORT') }).strict()
  ,z.object({ jobId: z.uuid(), workspaceId: z.uuid(), assetId: z.uuid(), transcriptId: z.uuid(), jobType: z.literal('TRANSCRIPTION') }).strict()
  ,z.object({ jobId: z.uuid(), workspaceId: z.uuid(), assetId: z.uuid(), transcriptId: z.uuid(), candidateSetId: z.uuid(), jobType: z.literal('CLIP_CANDIDATE_GENERATION') }).strict()
  ,z.object({ jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),transcriptId:z.uuid(),candidateSetId:z.uuid(),rankingSetId:z.uuid(),jobType:z.literal('SEMANTIC_RANKING') }).strict()
  ,z.object({ jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),transcriptId:z.uuid(),candidateSetId:z.uuid(),rankingSetId:z.uuid(),selectionSetId:z.uuid(),jobType:z.literal('FINAL_CLIP_SELECTION') }).strict()
  ,z.object({ jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),selectionSetId:z.uuid(),renderSetId:z.uuid(),jobType:z.literal('FINAL_CLIP_RENDERING') }).strict()
  ,z.object({jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),renderSetId:z.uuid(),renderedClipId:z.uuid(),transcriptId:z.uuid(),captionSetId:z.uuid(),jobType:z.literal('CAPTION_GENERATION')}).strict()
  ,z.object({jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),renderedClipId:z.uuid(),reframePlanSetId:z.uuid(),jobType:z.literal('VIDEO_REFRAME_PLANNING')}).strict()
  ,z.object({jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),renderedClipId:z.uuid(),captionSetId:z.uuid(),reframePlanSetId:z.uuid(),finalCompositionSetId:z.uuid(),jobType:z.literal('FINAL_VIDEO_COMPOSITION')}).strict()
  ,z.object({jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),renderedClipId:z.uuid(),captionSetId:z.uuid(),reframePlanSetId:z.uuid(),enhancedCompositionSetId:z.uuid(),jobType:z.literal('ENHANCED_VIDEO_COMPOSITION')}).strict()
  ,z.object({jobId:z.uuid(),workspaceId:z.uuid(),assetId:z.uuid(),clipEditRenderId:z.uuid(),revisionId:z.uuid(),jobType:z.literal('CLIP_EDIT_RENDERING')}).strict()
]);
export type QueueMessage = z.infer<typeof queueMessageSchema>;
export const URL_IMPORT_STAGES = [
  { key: 'VALIDATE_URL', progress: 10 }, { key: 'DOWNLOAD_SOURCE', progress: 45 },
  { key: 'INSPECT_IMPORTED_MEDIA', progress: 65 }, { key: 'STORE_IMPORTED_SOURCE', progress: 85 },
  { key: 'FINALIZE_URL_IMPORT', progress: 100 }
] as const;
export const finalCompositionRequestSchema=z.object({captionSetId:z.uuid(),reframePlanSetId:z.uuid()}).strict();
export const enhancedCompositionRequestSchema=z.object({captionSetId:z.uuid(),reframePlanSetId:z.uuid(),presentationProfile:z.enum(['CLEAN','BOLD_HIGHLIGHT'])}).strict();
export const CLIP_EDIT_SPEC_VERSION='clip-edit-spec-v1';
export const CLIP_EDIT_RENDER_VERSION='clip-edit-render-v1';
export const clipEditRevisionRequestSchema=z.object({
  parentRevisionId:z.uuid().nullable().optional(),trimStartMs:z.number().int().min(0),trimEndMs:z.number().int().positive(),
  captionsEnabled:z.boolean().default(true),captionPresentationProfile:z.enum(['CLEAN','BOLD_HIGHLIGHT']).default('BOLD_HIGHLIGHT'),
  cropMode:z.enum(['AUTO','MANUAL_STATIC']).default('AUTO'),manualCenterX:z.number().min(0).max(1).nullable().default(null),manualCenterY:z.number().min(0).max(1).nullable().default(null),
  captionOverrides:z.array(z.object({captionCueId:z.uuid(),replacementText:z.string().normalize().trim().min(1).max(1000)}).strict()).max(200).default([])
}).strict().superRefine((value,context)=>{if(value.trimEndMs<=value.trimStartMs)context.addIssue({code:'custom',message:'trimEndMs must be greater than trimStartMs',path:['trimEndMs']});const manual=value.cropMode==='MANUAL_STATIC';if(manual&&(value.manualCenterX==null||value.manualCenterY==null))context.addIssue({code:'custom',message:'Manual crop requires both center coordinates',path:['cropMode']});if(!manual&&(value.manualCenterX!=null||value.manualCenterY!=null))context.addIssue({code:'custom',message:'Auto crop does not accept manual coordinates',path:['cropMode']});const ids=value.captionOverrides.map(item=>item.captionCueId);if(new Set(ids).size!==ids.length)context.addIssue({code:'custom',message:'Caption override IDs must be unique',path:['captionOverrides']});});
export type ClipEditRevisionRequest=z.infer<typeof clipEditRevisionRequestSchema>;
export function clipEditRevisionFingerprint(input:{projectWorkflowClipId:string;baseRenderedClipId:string;baseRenderedClipSha256:string;baseCaptionSetId:string;baseCaptionFingerprint:string;baseReframePlanSetId:string;baseReframeFingerprint:string;edit:ClipEditRevisionRequest}):string{return createHash('sha256').update(JSON.stringify({version:CLIP_EDIT_SPEC_VERSION,...input,edit:{...input.edit,captionOverrides:[...input.edit.captionOverrides].sort((a,b)=>a.captionCueId.localeCompare(b.captionCueId))}})).digest('hex');}

export const STAGES = [
  { key: 'VALIDATE', progress: 15 },
  { key: 'PROCESS', progress: 50 },
  { key: 'STORE_RESULT', progress: 85 },
  { key: 'FINALIZE', progress: 100 }
] as const;

export const mediaUploadRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(['video/mp4', 'video/quicktime', 'video/webm']),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional()
}).strict();
export type MediaUploadRequest = z.infer<typeof mediaUploadRequestSchema>;
export const finalizedUploadIdentitySchema=z.object({version:z.literal(1),key:z.string().min(1),etag:z.string().min(1).max(512),sizeBytes:z.number().int().positive(),contentType:z.string().min(1)}).strict();

export const mediaAssetStatuses = ['PENDING_UPLOAD','UPLOADED','INSPECTING','READY','REJECTED','FAILED','DELETED'] as const;
export type MediaAssetStatus = typeof mediaAssetStatuses[number];
const mediaTransitions: Readonly<Record<MediaAssetStatus, readonly MediaAssetStatus[]>> = {
  PENDING_UPLOAD: ['UPLOADED','REJECTED','DELETED'], UPLOADED: ['INSPECTING','REJECTED','DELETED'],
  INSPECTING: ['READY','REJECTED','FAILED'], READY: ['DELETED'], REJECTED: ['DELETED'], FAILED: ['DELETED'], DELETED: []
};
export function canTransitionMedia(from: MediaAssetStatus, to: MediaAssetStatus): boolean { return mediaTransitions[from].includes(to); }
export function assertMediaTransition(from: MediaAssetStatus, to: MediaAssetStatus): void {
  if (!canTransitionMedia(from, to)) throw new DomainError('INVALID_MEDIA_TRANSITION', `Cannot transition media from ${from} to ${to}`, 409);
}

export function sanitizeDisplayFileName(value: string): string {
  const base = value.replaceAll('\\', '/').split('/').pop() ?? 'video';
  const cleaned = Array.from(base).filter((character) => { const code = character.charCodeAt(0); return code > 31 && code !== 127; }).join('').trim().slice(0, 255);
  return cleaned || 'video';
}
export function validateUploadDeclaration(input: MediaUploadRequest, maxBytes: number): MediaUploadRequest {
  const parsed = mediaUploadRequestSchema.parse(input);
  if (parsed.sizeBytes > maxBytes) throw new DomainError('UPLOAD_TOO_LARGE', 'Declared upload exceeds the configured size limit', 413);
  return parsed;
}
export function sourceStorageKey(workspaceId: string, assetId: string): string { return `workspaces/${workspaceId}/media/${assetId}/source`; }
export function derivedStorageKey(workspaceId: string, assetId: string, sourceSha256: string, kind: 'proxy'|'thumbnail', extension: 'mp4'|'jpg'): string {
  return `workspaces/${workspaceId}/media/${assetId}/${sourceSha256}/v1/${kind}.${extension}`;
}
export function thumbnailTimestampSeconds(durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new DomainError('INVALID_DURATION', 'Duration must be positive');
  return Math.min(Math.max(durationSeconds * 0.1, 0), Math.max(durationSeconds - 0.05, 0));
}

export const MEDIA_STAGES = [
  { key: 'VALIDATE_OBJECT', progress: 8 }, { key: 'HASH_SOURCE', progress: 20 },
  { key: 'INSPECT_MEDIA', progress: 35 }, { key: 'VALIDATE_MEDIA', progress: 45 },
  { key: 'GENERATE_PROXY', progress: 75 }, { key: 'GENERATE_THUMBNAIL', progress: 90 },
  { key: 'FINALIZE_MEDIA', progress: 100 }
] as const;
export const TRANSCRIPTION_STAGES = [
  { key: 'VALIDATE_SOURCE', progress: 10 }, { key: 'EXTRACT_AUDIO', progress: 30 },
  { key: 'TRANSCRIBE', progress: 60 }, { key: 'NORMALIZE_TRANSCRIPT', progress: 75 },
  { key: 'PERSIST_TRANSCRIPT', progress: 90 }, { key: 'FINALIZE_TRANSCRIPT', progress: 100 }
] as const;
export const CANDIDATE_STAGES = [
  { key:'VALIDATE_TRANSCRIPT',progress:10 },{ key:'EXTRACT_BOUNDARIES',progress:25 },
  { key:'GENERATE_WINDOWS',progress:45 },{ key:'SCORE_WINDOWS',progress:60 },
  { key:'REDUCE_OVERLAP',progress:75 },{ key:'PERSIST_CANDIDATES',progress:90 },
  { key:'FINALIZE_CANDIDATES',progress:100 }
] as const;
export const SEMANTIC_RANKING_STAGES=[
  {key:'VALIDATE_CANDIDATE_SET',progress:8},{key:'BUILD_SEMANTIC_BATCHES',progress:18},
  {key:'SCORE_SEMANTIC_BATCHES',progress:62},{key:'SELECT_SEMANTIC_SHORTLIST',progress:72},
  {key:'GLOBAL_SEMANTIC_RERANK',progress:84},{key:'PERSIST_SEMANTIC_RANKING',progress:94},
  {key:'FINALIZE_SEMANTIC_RANKING',progress:100}
] as const;
export const FINAL_SELECTION_STAGES=[
  {key:'VALIDATE_RANKING',progress:10},{key:'BUILD_RANGE_OPTIONS',progress:25},
  {key:'REFINE_BOUNDARIES',progress:65},{key:'REDUCE_FINAL_OVERLAP',progress:78},
  {key:'PERSIST_SELECTIONS',progress:92},{key:'FINALIZE_SELECTIONS',progress:100}
] as const;
export const CLIP_RENDER_STAGES=[
  {key:'VALIDATE_SELECTIONS',progress:8},{key:'PREPARE_SOURCE',progress:20},
  {key:'RENDER_CLIPS',progress:68},{key:'VERIFY_CLIPS',progress:80},
  {key:'PERSIST_ARTIFACTS',progress:94},{key:'FINALIZE_RENDER_SET',progress:100}
] as const;
export const CAPTION_STAGES=[
  {key:'VALIDATE_CAPTION_SOURCE',progress:10},{key:'BUILD_CAPTION_TIMELINE',progress:35},
  {key:'VALIDATE_CAPTION_TIMELINE',progress:55},{key:'SERIALIZE_CAPTIONS',progress:70},
  {key:'PERSIST_CAPTION_ARTIFACT',progress:90},{key:'FINALIZE_CAPTION_SET',progress:100}
] as const;
export const REFRAME_STAGES=[
  {key:'VALIDATE_REFRAME_SOURCE',progress:8},{key:'EXTRACT_ANALYSIS_FRAMES',progress:30},
  {key:'ANALYZE_VISUAL_FOCUS',progress:55},{key:'BUILD_FOCUS_TRACK',progress:68},
  {key:'BUILD_REFRAME_PLAN',progress:82},{key:'PERSIST_REFRAME_PLAN',progress:94},
  {key:'FINALIZE_REFRAME_PLAN',progress:100}
] as const;
export const FINAL_COMPOSITION_STAGES=[
  {key:'VALIDATE_INPUTS',progress:10},{key:'PREPARE_SOURCE',progress:22},
  {key:'BUILD_COMPOSITION_PLAN',progress:35},{key:'RENDER_FINAL_VIDEO',progress:72},
  {key:'VERIFY_FINAL_VIDEO',progress:84},{key:'PERSIST_FINAL_ARTIFACT',progress:94},
  {key:'FINALIZE_COMPOSITION',progress:100}
] as const;
export const ENHANCED_COMPOSITION_STAGES=[
  {key:'VALIDATE_INPUTS',progress:8},{key:'PREPARE_SOURCE',progress:18},
  {key:'BUILD_CAPTION_PRESENTATION',progress:32},{key:'BUILD_COMPOSITION_PLAN',progress:40},
  {key:'RENDER_ENHANCED_VIDEO',progress:74},{key:'VERIFY_ENHANCED_VIDEO',progress:86},
  {key:'PERSIST_ENHANCED_ARTIFACT',progress:95},{key:'FINALIZE_ENHANCED_COMPOSITION',progress:100}
] as const;
export const CLIP_EDIT_RENDER_STAGES=[
  {key:'VALIDATE_EDIT_REVISION',progress:8},{key:'PREPARE_SOURCE',progress:18},{key:'BUILD_EDIT_TIMELINE',progress:30},
  {key:'BUILD_CAPTION_PRESENTATION',progress:40},{key:'BUILD_EDIT_CROP_PLAN',progress:48},{key:'RENDER_EDIT_REVISION',progress:74},
  {key:'VERIFY_EDIT_RENDER',progress:86},{key:'PERSIST_EDIT_ARTIFACT',progress:95},{key:'FINALIZE_EDIT_RENDER',progress:100}
] as const;
export function finalClipStorageKey(workspaceId:string,renderSetId:string,selectionId:string):string{return `workspaces/${workspaceId}/clip-renders/${renderSetId}/${selectionId}.mp4`;}
export function captionStorageKey(workspaceId:string,captionSetId:string):string{return`workspaces/${workspaceId}/caption-sets/${captionSetId}/captions.vtt`;}
export function finalSocialVideoStorageKey(workspaceId:string,compositionSetId:string):string{return`workspaces/${workspaceId}/final-compositions/${compositionSetId}/final.mp4`;}
export function enhancedSocialVideoStorageKey(workspaceId:string,compositionSetId:string):string{return`workspaces/${workspaceId}/enhanced-compositions/${compositionSetId}/final.mp4`;}
export function editedSocialVideoStorageKey(workspaceId:string,revisionId:string):string{return`workspaces/${workspaceId}/clip-edits/${revisionId}/final.mp4`;}

export const PROJECT_WORKFLOW_VERSION='project-workflow-v1';
export const createProjectSchema=z.object({title:z.string().trim().min(1).max(160)}).strict();
export const attachProjectSourceSchema=z.object({videoAssetId:z.string().uuid()}).strict();
export const startProjectWorkflowSchema=z.object({targetOutputProfile:z.literal('ENHANCED').default('ENHANCED'),presentationProfile:z.enum(['CLEAN','BOLD_HIGHLIGHT']).default('BOLD_HIGHLIGHT')}).strict();
export function projectWorkflowFingerprint(input:{projectId:string;sourceVideoAssetId:string;targetOutputProfile:'ENHANCED';presentationProfile:'CLEAN'|'BOLD_HIGHLIGHT'}):string{return createHash('sha256').update(JSON.stringify({...input,workflowVersion:PROJECT_WORKFLOW_VERSION})).digest('hex');}
export function transcriptionAudioKey(workspaceId: string, assetId: string, sourceSha256: string): string { return `workspaces/${workspaceId}/media/${assetId}/${sourceSha256}/transcription-audio-v1/audio.flac`; }
export const transcriptStatuses = ['BUILDING','READY','FAILED','CANCELLED'] as const;
export function canTransitionTranscript(from: typeof transcriptStatuses[number], to: typeof transcriptStatuses[number]): boolean { return ({ BUILDING:['READY','FAILED','CANCELLED'], READY:[], FAILED:[], CANCELLED:[] } as const)[from].includes(to as never); }
