import type { Prisma, PrismaClient } from '@clip/database';
import { buildClipEditRenderArgs, buildFinalCompositionArgs, manualStaticEditCrop, projectEditCropPlan,
  serializeAssCaptions, type CompositionKeyframe } from '@clip/video-engine';
import { CAPTION_PRESENTATION_PROFILES, buildCaptionPresentation, projectCaptionTimelineForEdit,
  serializeCaptionPresentationAss } from '@clip/caption-engine';
import { MEDIA_OPERATIONS_VERSION, type MediaOperationRequest } from '@clip/video-engine/isolated-media';
import { assertIsolatedRenderProfile, type DerivedMediaPolicy, type MediaExecutionPlan } from './media-operation-plan.js';

const clipInclude = { artifact: true, clipRenderSet: true } as const;
const captionInclude = { cues: { orderBy: { sequence: 'asc' } } } as const;
const reframeInclude = { keyframes: { orderBy: { sequence: 'asc' } } } as const;
type Clip = Prisma.RenderedClipGetPayload<{ include: typeof clipInclude }>;
type Captions = Prisma.CaptionSetGetPayload<{ include: typeof captionInclude }>;
type Reframe = Prisma.ReframePlanSetGetPayload<{ include: typeof reframeInclude }>;
function need(value: unknown): asserts value { if (!value) throw new Error('MEDIA_NOT_AUTHORIZED'); }

/** Requests select a durable operation only. Source, captions, trim and crop are
 * loaded independently of the worker and re-read by the broker's result fence. */
export async function authorizeDerivedMedia(db: PrismaClient, workerId: string, request: MediaOperationRequest,
  maxInputBytes: number, policy: DerivedMediaPolicy | undefined) {
  need(policy);
  const type = { 'reframe-frame': 'VIDEO_REFRAME_PLANNING', composition: 'FINAL_VIDEO_COMPOSITION',
    'enhanced-composition': 'ENHANCED_VIDEO_COMPOSITION', 'clip-edit': 'CLIP_EDIT_RENDERING' } as const;
  need(request.operation in type);
  const operation = request.operation as keyof typeof type;
  const attempt = await db.jobAttempt.findFirst({ where: { id: request.attemptId, workerId, status: 'RUNNING',
    leaseExpiresAt: { gt: new Date() }, job: { type: type[operation], workspaceId: request.workspaceId,
      videoAssetId: request.assetId, currentAttemptId: request.attemptId, status: 'RUNNING', cancelRequestedAt: null,
      videoAsset: { workspaceId: request.workspaceId, status: 'READY' } } }, include: { job: true } });
  need(attempt);
  const sourceFor = (clip: Clip) => {
    const a = clip.artifact, set = clip.clipRenderSet;
    need(clip.workspaceId === request.workspaceId && set.workspaceId === request.workspaceId && set.videoAssetId === request.assetId &&
      set.status === 'READY' && a.workspaceId === request.workspaceId && a.videoAssetId === request.assetId && a.type === 'FINAL_CLIP_VIDEO' &&
      clip.sha256 === request.sha256 && a.sha256 === clip.sha256 && Number(a.sizeBytes) === Number(clip.fileSizeBytes) &&
      a.contentType === 'video/mp4' && Number.isSafeInteger(Number(a.sizeBytes)) && Number(a.sizeBytes) > 0 && Number(a.sizeBytes) <= maxInputBytes &&
      Number.isInteger(clip.actualDurationMs) && clip.actualDurationMs > 0 && clip.actualDurationMs <= 86400000 &&
      Number.isInteger(clip.width) && clip.width >= 2 && clip.width <= 3840 && Number.isInteger(clip.height) && clip.height >= 2 && clip.height <= 3840);
    return { key: a.storageKey, sizeBytes: Number(a.sizeBytes), contentType: a.contentType };
  };
  if (request.operation === 'reframe-frame') {
    const set = await db.reframePlanSet.findFirst({ where: { id: attempt.job.reframePlanSetId ?? '', workspaceId: request.workspaceId,
      status: 'BUILDING' }, include: { renderedClip: { include: clipInclude } } }); need(set);
    const clip = set.renderedClip, source = sourceFor(clip);
    need(set.sourceWidth === clip.width && set.sourceHeight === clip.height && set.sourceDurationMs === clip.actualDurationMs &&
      Number.isInteger(policy.sampleIntervalMs) && policy.sampleIntervalMs >= 100 && policy.sampleIntervalMs <= 60000 && set.sampleIntervalMs === policy.sampleIntervalMs &&
      Number.isInteger(policy.maxFrames) && policy.maxFrames >= 2 && policy.maxFrames <= 2000 &&
      request.frameIndex < Math.min(policy.maxFrames, Math.max(1, Math.ceil(clip.actualDurationMs/policy.sampleIntervalMs))));
    const plan: MediaExecutionPlan = { version: MEDIA_OPERATIONS_VERSION, operation, maxOutputBytes: 230500,
      frameIndex: request.frameIndex, sampleIntervalMs: policy.sampleIntervalMs };
    return { source, plan, durationMs: clip.actualDurationMs, fence: JSON.stringify({ source, plan, setId: set.id,
      fingerprint: set.configurationFingerprint, clipSha: clip.sha256 }), composition: false as const };
  }
  const profile = policy.profile;
  assertIsolatedRenderProfile({ ...profile, maxDimension: 1920 });
  need(profile.width === 1080 && profile.height === 1920 && /^[A-Za-z0-9 _-]{1,100}$/.test(profile.fontName) &&
    Number.isInteger(profile.fontSize) && profile.fontSize >= 8 && profile.fontSize <= 200 &&
    Number.isInteger(profile.maxLineCharacters) && profile.maxLineCharacters >= 1 && profile.maxLineCharacters <= 200);
  const validateTimelines = (clip: Clip, caption: Captions, reframe: Reframe) => {
    need(caption.workspaceId === request.workspaceId && reframe.workspaceId === request.workspaceId && caption.status === 'READY' &&
      reframe.status === 'READY' && caption.renderedClipId === clip.id && reframe.renderedClipId === clip.id &&
      caption.timelineDurationMs === clip.actualDurationMs && reframe.sourceDurationMs === clip.actualDurationMs &&
      reframe.sourceWidth === clip.width && reframe.sourceHeight === clip.height && caption.cues.length <= 2000 &&
      reframe.keyframes.length > 0 && reframe.keyframes.length <= 2000);
    need(caption.cues.every((cue, i) => cue.workspaceId === request.workspaceId && Number.isInteger(cue.sequence) && cue.sequence >= 0 &&
      cue.sequence === caption.cues[0]!.sequence+i && cue.startMs >= 0 && cue.endMs > cue.startMs &&
      cue.endMs <= clip.actualDurationMs && cue.text.length <= 10000 && (i === 0 || cue.startMs >= caption.cues[i-1]!.startMs)));
    const first = reframe.keyframes[0]!;
    need(reframe.keyframes.every((k, i) => k.workspaceId === request.workspaceId && Number.isInteger(k.sequence) && k.sequence >= 0 && k.sequence === first.sequence+i &&
      [k.timestampMs,k.cropX,k.cropY,k.cropWidth,k.cropHeight].every(Number.isInteger) && k.timestampMs >= 0 && k.timestampMs <= clip.actualDurationMs &&
      k.cropX >= 0 && k.cropY >= 0 && k.cropWidth >= 2 && k.cropHeight >= 2 && k.cropWidth === first.cropWidth && k.cropHeight === first.cropHeight &&
      k.cropX+k.cropWidth <= clip.width && k.cropY+k.cropHeight <= clip.height && (i === 0 || k.timestampMs > reframe.keyframes[i-1]!.timestampMs)));
  };
  let clip: Clip, captions: string | null, keyframes: CompositionKeyframe[], startMs = 0, endMs: number, fingerprint: string;
  if (request.operation === 'clip-edit') {
    const render = await db.clipEditRender.findFirst({ where: { id: attempt.job.clipEditRenderId ?? '', workspaceId: request.workspaceId,
      status: 'BUILDING' }, include: { revision: { include: { captionOverrides: true, baseRenderedClip: { include: clipInclude },
        baseCaptionSet: { include: captionInclude }, baseReframePlanSet: { include: reframeInclude }, projectWorkflowClip: true } } } }); need(render);
    const revision = render.revision; clip = revision.baseRenderedClip; sourceFor(clip);
    const caption = revision.baseCaptionSet, reframe = revision.baseReframePlanSet;
    validateTimelines(clip, caption, reframe);
    need(revision.workspaceId === request.workspaceId && revision.projectWorkflowClip.workspaceId === request.workspaceId && revision.projectWorkflowClip.renderedClipId === clip.id &&
      revision.trimStartMs >= 0 && revision.trimEndMs > revision.trimStartMs && revision.trimEndMs <= clip.actualDurationMs &&
      render.requestedDurationMs === revision.trimEndMs-revision.trimStartMs);
    startMs = revision.trimStartMs; endMs = revision.trimEndMs;
    need(await db.transcript.count({ where: { id: caption.transcriptId, workspaceId: request.workspaceId, videoAssetId: request.assetId, status: 'READY' } }));
    const words = await db.transcriptWord.findMany({ where: { transcriptId: caption.transcriptId }, orderBy: { index: 'asc' } });
    const overrides = new Map(revision.captionOverrides.map(row => { need(caption.cues.some(cue => cue.id === row.captionCueId)); return [row.captionCueId,row.replacementText]; }));
    const projected = projectCaptionTimelineForEdit(caption.cues, words, clip.requestedStartMs, startMs, endMs, overrides);
    captions = revision.captionsEnabled ? serializeCaptionPresentationAss(buildCaptionPresentation(projected.cues, projected.words, 0,
      endMs-startMs, CAPTION_PRESENTATION_PROFILES[revision.captionPresentationProfile])) : null;
    keyframes = revision.cropMode === 'MANUAL_STATIC' ? manualStaticEditCrop(revision.manualCenterX!, revision.manualCenterY!, clip.width, clip.height, endMs-startMs) :
      projectEditCropPlan(reframe.keyframes, startMs, endMs, clip.width, clip.height);
    buildClipEditRenderArgs('/input/media', captions === null ? undefined : '/input/captions.ass', '/scratch/result.mp4', startMs, endMs,
      clip.audioCodec !== null, clip.width, clip.height, keyframes, profile);
    fingerprint = revision.configurationFingerprint;
  } else {
    const include = { renderedClip: { include: clipInclude }, captionSet: { include: captionInclude }, reframePlanSet: { include: reframeInclude } } as const;
    const set = request.operation === 'composition' ? await db.finalCompositionSet.findFirst({ where: {
      id: attempt.job.finalCompositionSetId ?? '', workspaceId: request.workspaceId, status: 'BUILDING' }, include }) :
      await db.enhancedCompositionSet.findFirst({ where: { id: attempt.job.enhancedCompositionSetId ?? '', workspaceId: request.workspaceId, status: 'BUILDING' }, include });
    need(set); clip = set.renderedClip; sourceFor(clip); validateTimelines(clip, set.captionSet, set.reframePlanSet);
    need(await db.transcript.count({ where: { id: set.captionSet.transcriptId, workspaceId: request.workspaceId, videoAssetId: request.assetId, status: 'READY' } }));
    need(set.requestedDurationMs === clip.actualDurationMs && set.outputWidth === profile.width && set.outputHeight === profile.height);
    keyframes = set.reframePlanSet.keyframes; endMs = clip.actualDurationMs; fingerprint = set.configurationFingerprint;
    if ('presentationProfile' in set) {
      const words = await db.transcriptWord.findMany({ where: { transcriptId: set.captionSet.transcriptId }, orderBy: { index: 'asc' } });
      captions = serializeCaptionPresentationAss(buildCaptionPresentation(set.captionSet.cues, words, clip.requestedStartMs, endMs,
        CAPTION_PRESENTATION_PROFILES[set.presentationProfile]));
    } else captions = serializeAssCaptions(set.captionSet.cues, profile);
    buildFinalCompositionArgs('/input/media','/input/captions.ass','/scratch/result.mp4',clip.audioCodec !== null,clip.width,clip.height,keyframes,profile);
  }
  need(captions === null || Buffer.byteLength(captions) <= 524288);
  const source = sourceFor(clip), plan: MediaExecutionPlan = { version: MEDIA_OPERATIONS_VERSION, operation, maxOutputBytes: profile.maxOutputBytes,
    startMs, endMs, hasAudio: clip.audioCodec !== null, crf: profile.crf, preset: profile.preset, audioBitrate: profile.audioBitrate,
    audioSampleRate: profile.audioSampleRate, sourceWidth: clip.width, sourceHeight: clip.height, width: profile.width, height: profile.height,
    keyframes: keyframes.map(({ timestampMs,cropX,cropY,cropWidth,cropHeight }) => ({ timestampMs,cropX,cropY,cropWidth,cropHeight })), captions };
  return { source, plan, durationMs: endMs-startMs, fence: JSON.stringify({ source, plan, fingerprint }), composition: true as const };
}
