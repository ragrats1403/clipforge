import { createHash, randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { AttemptStatus, JobStatus, OutboxStatus, StageStatus, type PrismaClient } from '@clip/database';
import { enqueueSynthetic } from '@clip/queue';
import { processSynthetic, queueMessageSchema, STAGES, syntheticInputSchema, type QueueMessage, type SyntheticResult } from '@clip/shared';
import type { ObjectStorageProvider } from '@clip/storage';

export interface WorkerLog { info(data: object, message: string): void; error(data: object, message: string): void; }
export interface JobClaim { jobId: string; workspaceId: string; attemptId: string; attemptNumber: number; workerId: string; }
const silentLog: WorkerLog = { info() {}, error() {} };
const LEASE_EXPIRED = 'WORKER_LEASE_EXPIRED';

export function isLeaseExpired(leaseExpiresAt: Date, now = new Date()): boolean { return leaseExpiresAt.getTime() < now.getTime(); }

export class SyntheticJobProcessor {
  constructor(
    private readonly db: PrismaClient,
    private readonly objects: ObjectStorageProvider,
    private readonly workerId: string,
    private readonly leaseDurationMs: number,
    private readonly heartbeatIntervalMs: number,
    private readonly log: WorkerLog = silentLog
  ) {}

  async claim(rawMessage: QueueMessage): Promise<JobClaim | null> {
    const message = queueMessageSchema.parse(rawMessage);
    if (message.jobType !== 'SYNTHETIC_PIPELINE') return null;
    return this.db.$transaction(async (tx) => {
      const claimed = await tx.processingJob.updateMany({
        where: { id: message.jobId, workspaceId: message.workspaceId, type: message.jobType, status: JobStatus.QUEUED, currentAttemptId: null },
        data: { status: JobStatus.RUNNING, startedAt: new Date(), version: { increment: 1 } }
      });
      if (claimed.count === 0) return null;
      const attemptNumber = (await tx.jobAttempt.aggregate({ where: { jobId: message.jobId }, _max: { attemptNumber: true } }))._max.attemptNumber ?? 0;
      const now = new Date();
      const attempt = await tx.jobAttempt.create({ data: {
        id: randomUUID(), jobId: message.jobId, attemptNumber: attemptNumber + 1, workerId: this.workerId,
        heartbeatAt: now, leaseExpiresAt: new Date(now.getTime() + this.leaseDurationMs)
      } });
      await tx.processingJob.update({ where: { id: message.jobId }, data: { currentAttemptId: attempt.id } });
      return { jobId: message.jobId, workspaceId: message.workspaceId, attemptId: attempt.id, attemptNumber: attempt.attemptNumber, workerId: this.workerId };
    });
  }

  async heartbeat(claim: JobClaim, now = new Date()): Promise<boolean> {
    const updated = await this.db.jobAttempt.updateMany({
      where: { id: claim.attemptId, jobId: claim.jobId, workerId: claim.workerId, status: AttemptStatus.RUNNING, job: { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING } },
      data: { heartbeatAt: now, leaseExpiresAt: new Date(now.getTime() + this.leaseDurationMs) }
    });
    return updated.count === 1;
  }

  async ownsValidClaim(claim: JobClaim, now = new Date()): Promise<boolean> {
    return (await this.db.jobAttempt.count({ where: {
      id: claim.attemptId, jobId: claim.jobId, workerId: claim.workerId, status: AttemptStatus.RUNNING,
      leaseExpiresAt: { gt: now }, job: { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING }
    } })) === 1;
  }

  async process(rawMessage: QueueMessage): Promise<void> {
    const claim = await this.claim(rawMessage);
    if (!claim) return;
    const timer = setInterval(() => void this.heartbeat(claim).catch((error: unknown) => this.log.error({ attemptId: claim.attemptId, error: boundedError(error) }, 'heartbeat failed')), this.heartbeatIntervalMs);
    try { await this.execute(claim); } finally { clearInterval(timer); }
  }

  async execute(claim: JobClaim): Promise<void> {
    const context = { jobId: claim.jobId, workspaceId: claim.workspaceId, attemptId: claim.attemptId, workerId: claim.workerId };
    this.log.info(context, 'job attempt started');
    try {
      const job = await this.db.processingJob.findUniqueOrThrow({ where: { id: claim.jobId }, include: { stages: true } });
      const input = syntheticInputSchema.parse(job.input);
      let result: SyntheticResult | undefined;
      for (const stage of STAGES) {
        const existing = job.stages.find((item) => item.key === stage.key);
        if (existing?.status === StageStatus.SUCCEEDED) { if (stage.key === 'PROCESS') result = processSynthetic(input); continue; }
        if (await this.cancelIfRequested(claim)) return;
        await this.requireValidClaim(claim);
        const started = await this.db.jobStage.updateMany({ where: { jobId: claim.jobId, key: stage.key, status: { in: [StageStatus.PENDING, StageStatus.FAILED] }, job: { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING } }, data: { status: StageStatus.RUNNING, startedAt: new Date(), errorCode: null, errorMessage: null } });
        if (started.count !== 1) throw new StaleClaimError();
        if (stage.key === 'VALIDATE') syntheticInputSchema.parse(input);
        if (stage.key === 'PROCESS') {
          if (input.failOnce && claim.attemptNumber === 1) throw new SyntheticFailure('SYNTHETIC_FAIL_ONCE', 'Requested deterministic first-attempt failure');
          result = processSynthetic(input);
        }
        if (stage.key === 'STORE_RESULT') { result ??= processSynthetic(input); await this.storeResult(claim, result); }
        if (await this.cancelIfRequested(claim)) return;
        await this.requireValidClaim(claim);
        if (stage.key === 'FINALIZE') {
          result ??= processSynthetic(input);
          const persisted = { normalizedMessage: result.normalizedMessage, repeat: result.repeat, output: result.output };
          const finalized = await this.db.processingJob.updateMany({ where: { id: claim.jobId, status: JobStatus.RUNNING, currentAttemptId: claim.attemptId, cancelRequestedAt: null }, data: { status: JobStatus.SUCCEEDED, result: persisted, progress: 100, completedAt: new Date(), currentAttemptId: null, version: { increment: 1 } } });
          if (finalized.count !== 1) throw new StaleClaimError();
        } else {
          const progressed = await this.db.processingJob.updateMany({ where: { id: claim.jobId, status: JobStatus.RUNNING, currentAttemptId: claim.attemptId }, data: { progress: stage.progress, version: { increment: 1 } } });
          if (progressed.count !== 1) throw new StaleClaimError();
        }
        const completed = await this.db.jobStage.updateMany({ where: { jobId: claim.jobId, key: stage.key, status: StageStatus.RUNNING, job: stage.key === 'FINALIZE' ? { status: JobStatus.SUCCEEDED } : { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING } }, data: { status: StageStatus.SUCCEEDED, progress: stage.progress, completedAt: new Date() } });
        if (completed.count !== 1) throw new StaleClaimError();
      }
      await this.db.jobAttempt.updateMany({ where: { id: claim.attemptId, workerId: claim.workerId, status: AttemptStatus.RUNNING }, data: { status: AttemptStatus.SUCCEEDED, finishedAt: new Date() } });
      this.log.info(context, 'job attempt succeeded');
    } catch (error) {
      if (error instanceof StaleClaimError) { this.log.info(context, 'stale worker fenced'); return; }
      const code = error instanceof SyntheticFailure ? error.code : 'WORKER_ERROR';
      const errorMessage = boundedError(error);
      await this.db.$transaction([
        this.db.jobStage.updateMany({ where: { jobId: claim.jobId, status: StageStatus.RUNNING, job: { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING } }, data: { status: StageStatus.FAILED, failedAt: new Date(), errorCode: code, errorMessage } }),
        this.db.processingJob.updateMany({ where: { id: claim.jobId, status: JobStatus.RUNNING, currentAttemptId: claim.attemptId }, data: { status: JobStatus.FAILED, failedAt: new Date(), lastErrorCode: code, lastErrorMessage: errorMessage, currentAttemptId: null, version: { increment: 1 } } }),
        this.db.jobAttempt.updateMany({ where: { id: claim.attemptId, workerId: claim.workerId, status: AttemptStatus.RUNNING }, data: { status: AttemptStatus.FAILED, finishedAt: new Date(), errorCode: code, errorMessage } })
      ]);
      this.log.error({ ...context, errorCode: code }, 'job attempt failed');
    }
  }

  private async requireValidClaim(claim: JobClaim): Promise<void> { if (!(await this.ownsValidClaim(claim))) throw new StaleClaimError(); }

  private async cancelIfRequested(claim: JobClaim): Promise<boolean> {
    const cancelled = await this.db.processingJob.updateMany({ where: { id: claim.jobId, status: JobStatus.CANCEL_REQUESTED, currentAttemptId: claim.attemptId }, data: { status: JobStatus.CANCELLED, cancelledAt: new Date(), currentAttemptId: null, version: { increment: 1 } } });
    if (cancelled.count === 0) return false;
    const now = new Date();
    await this.db.$transaction([
      this.db.jobStage.updateMany({ where: { jobId: claim.jobId, status: { in: [StageStatus.PENDING, StageStatus.RUNNING] } }, data: { status: StageStatus.CANCELLED, cancelledAt: now } }),
      this.db.jobAttempt.updateMany({ where: { id: claim.attemptId, workerId: claim.workerId, status: AttemptStatus.RUNNING }, data: { status: AttemptStatus.CANCELLED, finishedAt: now } })
    ]);
    return true;
  }

  private async storeResult(claim: JobClaim, result: SyntheticResult): Promise<void> {
    await this.requireValidClaim(claim);
    const body = Buffer.from(`${JSON.stringify(result)}\n`, 'utf8');
    const sha256 = createHash('sha256').update(body).digest('hex');
    const key = `workspaces/${claim.workspaceId}/jobs/${claim.jobId}/synthetic-result-${sha256}.json`;
    await this.objects.putObject(key, body, 'application/json');
    if (await this.cancelIfRequested(claim)) return;
    await this.requireValidClaim(claim);
    await this.db.$transaction(async (tx) => {
      const owns = await tx.processingJob.count({ where: { id: claim.jobId, status: JobStatus.RUNNING, currentAttemptId: claim.attemptId } });
      if (owns !== 1) throw new StaleClaimError();
      await tx.artifact.upsert({ where: { jobId_type_artifactKey: { jobId: claim.jobId, type: 'SYNTHETIC_RESULT', artifactKey: 'canonical' } }, update: {}, create: { workspaceId: claim.workspaceId, jobId: claim.jobId, type: 'SYNTHETIC_RESULT', artifactKey: 'canonical', storageProvider: 's3-compatible', storageKey: key, contentType: 'application/json', sizeBytes: BigInt(body.byteLength), sha256 } });
    });
  }
}

export class OutboxPublisher {
  constructor(private readonly db: PrismaClient, private readonly queue: Queue<QueueMessage>, private readonly reconciliationIntervalMs: number) {}
  async publishBatch(limit = 20): Promise<number> {
    const events = await this.db.outboxEvent.findMany({ where: { status: OutboxStatus.PENDING, availableAt: { lte: new Date() } }, orderBy: { createdAt: 'asc' }, take: limit });
    let published = 0;
    for (const event of events) {
      const claimed = await this.db.outboxEvent.updateMany({ where: { id: event.id, status: OutboxStatus.PENDING }, data: { status: OutboxStatus.PUBLISHING, lockedAt: new Date(), publishAttempts: { increment: 1 } } });
      if (claimed.count === 0) continue;
      try { await enqueueSynthetic(this.queue, queueMessageSchema.parse(event.payload), event.id); await this.db.outboxEvent.update({ where: { id: event.id }, data: { status: OutboxStatus.PUBLISHED, publishedAt: new Date(), lockedAt: null, lastError: null } }); published++; }
      catch (error) { await this.db.outboxEvent.update({ where: { id: event.id }, data: { status: OutboxStatus.PENDING, lockedAt: null, lastError: boundedError(error), availableAt: new Date(Date.now() + 1000) } }); }
    }
    return published;
  }

  async recoverStaleRunning(now = new Date()): Promise<number> {
    const staleJobs = await this.db.processingJob.findMany({ where: { status: { in: [JobStatus.RUNNING, JobStatus.CANCEL_REQUESTED] }, currentAttemptId: { not: null }, attempts: { some: { status: AttemptStatus.RUNNING, leaseExpiresAt: { lt: now } } } }, select: { id: true, workspaceId: true, videoAssetId: true, transcriptId: true, candidateSetId:true,semanticRankingSetId:true,finalSelectionSetId:true,clipRenderSetId:true,captionSetId:true,reframePlanSetId:true,finalCompositionSetId:true,enhancedCompositionSetId:true,clipEditRenderId:true,mediaImportId:true,input:true,type: true, status: true, currentAttemptId: true, retryCount: true, maxRetries: true } });
    let recovered = 0;
    for (const job of staleJobs) {
      const attemptId = job.currentAttemptId;
      if (!attemptId) continue;
      const changed = await this.db.$transaction(async (tx) => {
        const attempt = await tx.jobAttempt.findFirst({ where: { id: attemptId, jobId: job.id, status: AttemptStatus.RUNNING, leaseExpiresAt: { lt: now } } });
        if (!attempt) return false;
        if (job.status === JobStatus.CANCEL_REQUESTED) {
          const cancelled = await tx.processingJob.updateMany({ where: { id: job.id, status: JobStatus.CANCEL_REQUESTED, currentAttemptId: attemptId }, data: { status: JobStatus.CANCELLED, cancelledAt: now, currentAttemptId: null, version: { increment: 1 } } });
          if (cancelled.count !== 1) return false;
          await tx.jobAttempt.update({ where: { id: attemptId }, data: { status: AttemptStatus.CANCELLED, finishedAt: now, errorCode: LEASE_EXPIRED, errorMessage: 'Worker lease expired after cancellation was requested' } });
          await tx.jobStage.updateMany({ where: { jobId: job.id, status: { in: [StageStatus.PENDING, StageStatus.RUNNING] } }, data: { status: StageStatus.CANCELLED, cancelledAt: now } });
          if (job.videoAssetId) await tx.videoAsset.updateMany({ where: { id: job.videoAssetId, status: 'INSPECTING' }, data: { status: 'FAILED', failureCode: 'INGESTION_CANCELLED', failureMessage: 'Media ingestion was cancelled after its worker lease expired' } });
          if (job.transcriptId) await tx.transcript.updateMany({ where: { id: job.transcriptId, status: 'BUILDING' }, data: { status: 'CANCELLED', failureCode: 'CANCELLED', failureMessage: 'Transcription was cancelled after its worker lease expired' } });
          if(job.candidateSetId)await tx.candidateSet.updateMany({where:{id:job.candidateSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Candidate generation was cancelled after its worker lease expired'}});
          if(job.semanticRankingSetId)await tx.semanticRankingSet.updateMany({where:{id:job.semanticRankingSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Semantic ranking was cancelled after its worker lease expired'}});
          if(job.finalSelectionSetId)await tx.finalClipSelectionSet.updateMany({where:{id:job.finalSelectionSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Final clip selection was cancelled after its worker lease expired'}});
          if(job.clipRenderSetId)await tx.clipRenderSet.updateMany({where:{id:job.clipRenderSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Clip rendering was cancelled after its worker lease expired'}});
          if(job.captionSetId)await tx.captionSet.updateMany({where:{id:job.captionSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Caption generation was cancelled after its worker lease expired'}});
          if(job.reframePlanSetId)await tx.reframePlanSet.updateMany({where:{id:job.reframePlanSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Reframe planning was cancelled after its worker lease expired'}});
          if(job.finalCompositionSetId)await tx.finalCompositionSet.updateMany({where:{id:job.finalCompositionSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Final composition was cancelled after its worker lease expired'}});
          if(job.enhancedCompositionSetId)await tx.enhancedCompositionSet.updateMany({where:{id:job.enhancedCompositionSetId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Enhanced composition was cancelled after its worker lease expired'}});
          if(job.clipEditRenderId)await tx.clipEditRender.updateMany({where:{id:job.clipEditRenderId,status:'BUILDING'},data:{status:'CANCELLED',failureCode:'CANCELLED',failureMessage:'Edit rendering was cancelled after its worker lease expired'}});
          return true;
        }
        const exhausted = job.retryCount >= job.maxRetries;
        const transitioned = await tx.processingJob.updateMany({ where: { id: job.id, status: JobStatus.RUNNING, currentAttemptId: attemptId }, data: exhausted
          ? { status: JobStatus.FAILED, failedAt: now, currentAttemptId: null, lastErrorCode: LEASE_EXPIRED, lastErrorMessage: 'Worker lease expired and recovery attempts are exhausted', version: { increment: 1 } }
          : { status: JobStatus.QUEUED, queuedAt: now, currentAttemptId: null, retryCount: { increment: 1 }, lastErrorCode: LEASE_EXPIRED, lastErrorMessage: 'Worker lease expired; job requeued', version: { increment: 1 } }
        });
        if (transitioned.count !== 1) return false;
        await tx.jobAttempt.update({ where: { id: attemptId }, data: { status: AttemptStatus.FAILED, finishedAt: now, errorCode: LEASE_EXPIRED, errorMessage: exhausted ? 'Worker lease expired; recovery attempts exhausted' : 'Worker lease expired; recovered for retry' } });
        await tx.jobStage.updateMany({ where: { jobId: job.id, status: StageStatus.RUNNING }, data: exhausted ? { status: StageStatus.FAILED, failedAt: now, errorCode: LEASE_EXPIRED, errorMessage: 'Worker lease expired' } : { status: StageStatus.PENDING, progress: 0, startedAt: null, errorCode: null, errorMessage: null } });
        if(!exhausted&&job.type==='SEMANTIC_RANKING')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='FINAL_CLIP_SELECTION')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='FINAL_CLIP_RENDERING')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='CAPTION_GENERATION')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='VIDEO_REFRAME_PLANNING')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='FINAL_VIDEO_COMPOSITION')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='ENHANCED_VIDEO_COMPOSITION')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if(!exhausted&&job.type==='CLIP_EDIT_RENDERING')await tx.jobStage.updateMany({where:{jobId:job.id,status:{not:StageStatus.CANCELLED}},data:{status:StageStatus.PENDING,progress:0,startedAt:null,completedAt:null,failedAt:null,errorCode:null,errorMessage:null}});
        if (exhausted && job.videoAssetId) await tx.videoAsset.updateMany({ where: { id: job.videoAssetId, status: 'INSPECTING' }, data: { status: 'FAILED', failureCode: LEASE_EXPIRED, failureMessage: 'Worker lease expired and recovery attempts are exhausted' } });
        if (exhausted && job.transcriptId) await tx.transcript.updateMany({ where: { id: job.transcriptId, status: 'BUILDING' }, data: { status: 'FAILED', failureCode: LEASE_EXPIRED, failureMessage: 'Worker lease expired and recovery attempts are exhausted' } });
        if(exhausted&&job.candidateSetId)await tx.candidateSet.updateMany({where:{id:job.candidateSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.semanticRankingSetId)await tx.semanticRankingSet.updateMany({where:{id:job.semanticRankingSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.finalSelectionSetId)await tx.finalClipSelectionSet.updateMany({where:{id:job.finalSelectionSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.clipRenderSetId)await tx.clipRenderSet.updateMany({where:{id:job.clipRenderSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.captionSetId)await tx.captionSet.updateMany({where:{id:job.captionSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.reframePlanSetId)await tx.reframePlanSet.updateMany({where:{id:job.reframePlanSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.finalCompositionSetId)await tx.finalCompositionSet.updateMany({where:{id:job.finalCompositionSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.enhancedCompositionSetId)await tx.enhancedCompositionSet.updateMany({where:{id:job.enhancedCompositionSetId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.clipEditRenderId)await tx.clipEditRender.updateMany({where:{id:job.clipEditRenderId,status:'BUILDING'},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});
        if(exhausted&&job.mediaImportId){await tx.mediaImport.updateMany({where:{id:job.mediaImportId,status:{not:'READY'}},data:{status:'FAILED',failureCode:LEASE_EXPIRED,failureMessage:'Worker lease expired and recovery attempts are exhausted'}});await tx.usageReservation.updateMany({where:{sourceType:'MEDIA_IMPORT',sourceId:job.mediaImportId,status:'ACTIVE'},data:{status:'RELEASED',releasedAt:now}});}
        if(!exhausted&&job.type==='MEDIA_URL_IMPORT'){
          await tx.mediaImport.updateMany({where:{id:job.mediaImportId!,status:{in:['VALIDATING','DOWNLOADING','INSPECTING','STORING']}},data:{status:'PENDING',downloadedBytes:0n,expectedBytes:null}});
          await tx.outboxEvent.create({data:{aggregateId:job.mediaImportId!,jobId:job.id,eventType:'media.url-import.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,importId:job.mediaImportId!,jobType:'MEDIA_URL_IMPORT'}}});return true;
        }
        if(!exhausted&&job.type==='FINAL_CLIP_RENDERING'){
          const renderInput=job.input as {selectionSetId:string;renderSetId:string};
          await tx.outboxEvent.create({data:{aggregateId:job.clipRenderSetId!,jobId:job.id,eventType:'final-clip-rendering.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,selectionSetId:renderInput.selectionSetId,renderSetId:renderInput.renderSetId,jobType:'FINAL_CLIP_RENDERING'}}});
          return true;
        }
        if(!exhausted&&job.type==='CAPTION_GENERATION'){
          const input=job.input as {renderSetId:string;renderedClipId:string;transcriptId:string;captionSetId:string};
          await tx.outboxEvent.create({data:{aggregateId:job.captionSetId!,jobId:job.id,eventType:'caption-generation.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,renderSetId:input.renderSetId,renderedClipId:input.renderedClipId,transcriptId:input.transcriptId,captionSetId:input.captionSetId,jobType:'CAPTION_GENERATION'}}});
          return true;
        }
        if(!exhausted&&job.type==='VIDEO_REFRAME_PLANNING'){
          const input=job.input as {renderedClipId:string;reframePlanSetId:string};
          await tx.outboxEvent.create({data:{aggregateId:job.reframePlanSetId!,jobId:job.id,eventType:'video-reframe-planning.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,renderedClipId:input.renderedClipId,reframePlanSetId:input.reframePlanSetId,jobType:'VIDEO_REFRAME_PLANNING'}}});
          return true;
        }
        if(!exhausted&&job.type==='FINAL_VIDEO_COMPOSITION'){
          const input=job.input as {renderedClipId:string;captionSetId:string;reframePlanSetId:string;finalCompositionSetId:string};
          await tx.outboxEvent.create({data:{aggregateId:job.finalCompositionSetId!,jobId:job.id,eventType:'final-video-composition.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,renderedClipId:input.renderedClipId,captionSetId:input.captionSetId,reframePlanSetId:input.reframePlanSetId,finalCompositionSetId:input.finalCompositionSetId,jobType:'FINAL_VIDEO_COMPOSITION'}}});
        }
        if(!exhausted&&job.type==='ENHANCED_VIDEO_COMPOSITION'){
          const input=job.input as {renderedClipId:string;captionSetId:string;reframePlanSetId:string;enhancedCompositionSetId:string};
          await tx.outboxEvent.create({data:{aggregateId:job.enhancedCompositionSetId!,jobId:job.id,eventType:'enhanced-video-composition.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,renderedClipId:input.renderedClipId,captionSetId:input.captionSetId,reframePlanSetId:input.reframePlanSetId,enhancedCompositionSetId:input.enhancedCompositionSetId,jobType:'ENHANCED_VIDEO_COMPOSITION'}}});
          return true;
        }
        if(!exhausted&&job.type==='CLIP_EDIT_RENDERING'){
          const input=job.input as {revisionId:string;clipEditRenderId:string};
          await tx.outboxEvent.create({data:{aggregateId:job.clipEditRenderId!,jobId:job.id,eventType:'clip-edit-rendering.queued.v1',payload:{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,revisionId:input.revisionId,clipEditRenderId:input.clipEditRenderId,jobType:'CLIP_EDIT_RENDERING'}}});
          return true;
        }
        if (!exhausted) {const candidateInput=job.input as {transcriptId?:string;candidateSetId?:string;rankingSetId?:string;selectionSetId?:string};const finalPayload={jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId!,transcriptId:candidateInput.transcriptId!,candidateSetId:candidateInput.candidateSetId!,rankingSetId:candidateInput.rankingSetId!,selectionSetId:job.finalSelectionSetId!,jobType:'FINAL_CLIP_SELECTION' as const};await tx.outboxEvent.create({ data: { aggregateId: job.finalSelectionSetId ?? job.semanticRankingSetId ?? job.candidateSetId ?? job.transcriptId ?? job.videoAssetId ?? job.id, jobId: job.id, eventType: job.type==='FINAL_CLIP_SELECTION'?'final-clip-selection.queued.v1':job.type==='SEMANTIC_RANKING'?'semantic-ranking.queued.v1':job.type === 'CLIP_CANDIDATE_GENERATION' ? 'candidate-set.queued.v1' : job.type === 'TRANSCRIPTION' ? 'transcription.queued.v1' : job.type === 'MEDIA_INGESTION' ? 'media.ingestion.queued.v1' : 'synthetic.job.queued.v1', payload: job.type==='FINAL_CLIP_SELECTION'?finalPayload:job.type==='SEMANTIC_RANKING'?{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,transcriptId:candidateInput.transcriptId,candidateSetId:candidateInput.candidateSetId,rankingSetId:job.semanticRankingSetId,jobType:job.type}:job.type==='CLIP_CANDIDATE_GENERATION'?{jobId:job.id,workspaceId:job.workspaceId,assetId:job.videoAssetId,transcriptId:candidateInput.transcriptId,candidateSetId:job.candidateSetId,jobType:job.type}:job.type === 'TRANSCRIPTION' ? { jobId: job.id, workspaceId: job.workspaceId, assetId: job.videoAssetId, transcriptId: job.transcriptId, jobType: job.type } : job.type === 'MEDIA_INGESTION' ? { jobId: job.id, workspaceId: job.workspaceId, assetId: job.videoAssetId, jobType: job.type } : { jobId: job.id, workspaceId: job.workspaceId, jobType: job.type } } });}
        return true;
      });
      if (changed) recovered++;
    }
    return recovered;
  }

  async reconcile(): Promise<void> {
    const stalePublisherClaim = new Date(Date.now() - this.reconciliationIntervalMs * 2);
    await this.db.outboxEvent.updateMany({ where: { status: OutboxStatus.PUBLISHING, lockedAt: { lt: stalePublisherClaim } }, data: { status: OutboxStatus.PENDING, lockedAt: null } });
    await this.recoverStaleRunning();
    const queuedJobs = await this.db.processingJob.findMany({ where: { status: JobStatus.QUEUED }, select: { outboxEvents: { where: { status: OutboxStatus.PUBLISHED }, orderBy: { createdAt: 'desc' }, take: 1 } } });
    for (const job of queuedJobs) { const event = job.outboxEvents[0]; if (event && !(await this.queue.getJob(event.id))) await this.db.outboxEvent.updateMany({ where: { id: event.id, status: OutboxStatus.PUBLISHED }, data: { status: OutboxStatus.PENDING, publishedAt: null } }); }
    await this.publishBatch();
  }
}

class SyntheticFailure extends Error { constructor(readonly code: string, message: string) { super(message); } }
export class StaleClaimError extends Error { constructor() { super('Worker no longer owns a valid job lease'); } }
function boundedError(error: unknown): string { return (error instanceof Error ? error.message : 'Unknown worker error').slice(0, 1000); }
