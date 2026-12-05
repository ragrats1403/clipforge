import { derivedMediaPolicy } from './derived-media-policy.js';
import '@clip/config/load-repository-env';
import { createServer } from 'node:http';
import { stat } from 'node:fs/promises';
import pino from 'pino';
import { Worker } from 'bullmq';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { createJobQueue, createRedis, SYNTHETIC_QUEUE } from '@clip/queue';
import type { QueueMessage } from '@clip/shared';
import { S3ObjectStorage } from '@clip/storage';
import { abortActiveMediaProcesses, activeMediaProcessCount, assertMediaTools } from '@clip/video-engine';
import { DeterministicSemanticProvider,DeterministicTranscriptionProvider,OpenAICompatibleLanguageModelProvider,WhisperHttpTranscriptionProvider } from '@clip/ai-engine';
import { MediaJobProcessor } from './media-services.js';
import { UrlImportJobProcessor } from './url-import-services.js';
import { TranscriptionJobProcessor } from './transcription-services.js';
import { OutboxPublisher, SyntheticJobProcessor } from './services.js';
import { CandidateJobProcessor } from './candidate-services.js';
import { SemanticRankingJobProcessor } from './semantic-ranking-services.js';
import { FinalSelectionJobProcessor } from './final-selection-services.js';
import { RenderJobProcessor } from './render-services.js';
import { CaptionJobProcessor } from './caption-services.js';
import { CenterFallbackFocusProvider, LocalOnnxFaceProvider } from '@clip/reframe-engine';
import { ReframeJobProcessor } from './reframe-services.js';
import { CompositionJobProcessor } from './composition-services.js';
import { EnhancedCompositionJobProcessor } from './enhanced-composition-services.js';
import { EmailDeliveryProcessor,SecurityNotificationProcessor,SmtpEmailProvider,type EmailDeliveryEvent } from './email-services.js';
import { ClipEditJobProcessor } from './clip-edit-services.js';
import { periodicTask } from './periodic-task.js';
import { productionProbeBroker } from './probe-bootstrap.js';

const config = loadConfig();
const probeBroker = await productionProbeBroker({ ...process.env, NODE_ENV: config.NODE_ENV, MEDIA_PROCESS_TIMEOUT_MS: String(config.MEDIA_PROCESS_TIMEOUT_MS), RENDER_PROCESS_TIMEOUT_MS: String(config.RENDER_PROCESS_TIMEOUT_MS), REFRAME_PROCESS_TIMEOUT_MS: String(config.REFRAME_PROCESS_TIMEOUT_MS), FINAL_COMPOSITION_PROCESS_TIMEOUT_MS: String(config.FINAL_COMPOSITION_PROCESS_TIMEOUT_MS) });
const logger = pino({ level: config.NODE_ENV === 'test' ? 'silent' : 'info', redact: ['req.headers.authorization', '*.url'] });
const prisma = createPrismaClient(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
const publisherRedis = createRedis(config.REDIS_URL);
const queue = createJobQueue(publisherRedis);
const storage = new S3ObjectStorage({ endpoint: config.S3_ENDPOINT, region: config.S3_REGION, bucket: config.S3_BUCKET, accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY, forcePathStyle: config.S3_FORCE_PATH_STYLE });
await storage.ensureBucket();
await assertMediaTools(config.FFMPEG_PATH, config.FFPROBE_PATH);
const processor = new SyntheticJobProcessor(prisma, storage, config.WORKER_ID, config.WORKER_LEASE_DURATION_MS, config.WORKER_HEARTBEAT_INTERVAL_MS, logger);
const mediaProcessor = new MediaJobProcessor(prisma, storage, { workerId: config.WORKER_ID, leaseDurationMs: config.WORKER_LEASE_DURATION_MS, heartbeatIntervalMs: config.WORKER_HEARTBEAT_INTERVAL_MS, maxUploadBytes: config.MAX_UPLOAD_BYTES, maxDurationSeconds: config.MAX_VIDEO_DURATION_SECONDS, ffmpegPath: config.FFMPEG_PATH, ffprobePath: config.FFPROBE_PATH, tempDir: config.MEDIA_TEMP_DIR, processTimeoutMs: config.MEDIA_PROCESS_TIMEOUT_MS }, logger, undefined, probeBroker, probeBroker);
const urlImportProcessor = new UrlImportJobProcessor(prisma,storage,config,logger,undefined,probeBroker);
const transcriptionProvider = config.TRANSCRIPTION_PROVIDER === 'whisper-http' ? new WhisperHttpTranscriptionProvider(config.TRANSCRIPTION_MODEL, config.TRANSCRIPTION_ENDPOINT, config.TRANSCRIPTION_API_KEY, config.TRANSCRIPTION_TIMEOUT_MS) : new DeterministicTranscriptionProvider(config.DETERMINISTIC_TRANSCRIPTION_FAIL_ONCE);
const transcriptionProcessor = new TranscriptionJobProcessor(prisma, storage, transcriptionProvider, { workerId: config.WORKER_ID, leaseDurationMs: config.WORKER_LEASE_DURATION_MS, heartbeatIntervalMs: config.WORKER_HEARTBEAT_INTERVAL_MS, ffmpegPath: config.FFMPEG_PATH, tempDir: config.MEDIA_TEMP_DIR, processTimeoutMs: config.MEDIA_PROCESS_TIMEOUT_MS }, logger, probeBroker);
const candidateProcessor = new CandidateJobProcessor(prisma,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,generation:{minDurationMs:config.MIN_CLIP_DURATION_SECONDS*1000,targetDurationMs:config.TARGET_CLIP_DURATION_SECONDS*1000,maxDurationMs:config.MAX_CLIP_DURATION_SECONDS*1000,boundarySearchRadiusMs:config.BOUNDARY_SEARCH_RADIUS_SECONDS*1000,maxRawWindows:config.MAX_RAW_WINDOWS,maxFinalCandidates:config.MAX_FINAL_CANDIDATES,overlapIouThreshold:config.OVERLAP_IOU_THRESHOLD,minCandidateWords:config.MIN_CANDIDATE_WORDS,inferredGapMs:config.INFERRED_SPEECH_GAP_MS,strongGapMs:config.STRONG_SPEECH_GAP_MS,diversityRadiusMs:config.CANDIDATE_DIVERSITY_RADIUS_SECONDS*1000,maxCandidatesPerRegion:config.MAX_CANDIDATES_PER_REGION}},logger);
const semanticProvider=config.SEMANTIC_PROVIDER==='openai-compatible'?new OpenAICompatibleLanguageModelProvider(config.SEMANTIC_MODEL,config.SEMANTIC_ENDPOINT,config.SEMANTIC_API_KEY,config.SEMANTIC_TIMEOUT_MS,config.SEMANTIC_PROVIDER_MAX_RETRIES,config.SEMANTIC_STRUCTURED_OUTPUT_MODE,{maxOutputTokens:config.SEMANTIC_MAX_OUTPUT_TOKENS,...(config.SEMANTIC_SEED===undefined?{}:{seed:config.SEMANTIC_SEED}),...(config.SEMANTIC_REASONING_EFFORT===undefined?{}:{reasoningEffort:config.SEMANTIC_REASONING_EFFORT})}):new DeterministicSemanticProvider();
const semanticProcessor=new SemanticRankingJobProcessor(prisma,semanticProvider,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,ranking:{batchSize:config.SEMANTIC_BATCH_SIZE,shortlistSize:config.SEMANTIC_SHORTLIST_SIZE,maxCandidateChars:config.SEMANTIC_MAX_CANDIDATE_CHARS,preContextSeconds:config.SEMANTIC_PRE_CONTEXT_SECONDS,postContextSeconds:config.SEMANTIC_POST_CONTEXT_SECONDS,providerMaxRetries:config.SEMANTIC_PROVIDER_MAX_RETRIES}},logger);
const finalSelectionProcessor=new FinalSelectionJobProcessor(prisma,semanticProvider,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,selection:{preMaxMs:config.REFINEMENT_PRE_MAX_SECONDS*1000,postMaxMs:config.REFINEMENT_POST_MAX_SECONDS*1000,maxStartOptions:config.REFINEMENT_MAX_START_OPTIONS,maxEndOptions:config.REFINEMENT_MAX_END_OPTIONS,maxRangeOptions:config.REFINEMENT_MAX_RANGE_OPTIONS,minDurationMs:config.FINAL_MIN_CLIP_SECONDS*1000,maxDurationMs:config.FINAL_MAX_CLIP_SECONDS*1000,topCandidateCount:config.TOP_SEMANTIC_CANDIDATES,maxClips:config.FINAL_MAX_CLIPS,overlapIouThreshold:config.FINAL_OVERLAP_IOU_THRESHOLD,batchSize:config.REFINEMENT_BATCH_SIZE,maxContextChars:config.REFINEMENT_MAX_CONTEXT_CHARS,strongGapMs:config.STRONG_SPEECH_GAP_MS}},logger);
const renderProfile={videoCodec:config.RENDER_VIDEO_CODEC,crf:config.RENDER_CRF,preset:config.RENDER_PRESET,pixelFormat:config.RENDER_PIXEL_FORMAT,audioCodec:config.RENDER_AUDIO_CODEC,audioBitrate:config.RENDER_AUDIO_BITRATE,audioSampleRate:config.RENDER_AUDIO_SAMPLE_RATE,maxDimension:config.RENDER_MAX_DIMENSION,durationToleranceMs:config.RENDER_DURATION_TOLERANCE_MS,maxOutputBytes:config.RENDER_MAX_OUTPUT_BYTES};
const renderProcessor=new RenderJobProcessor(prisma,storage,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,ffmpegPath:config.FFMPEG_PATH,ffprobePath:config.FFPROBE_PATH,tempDir:config.RENDER_TEMP_DIR,processTimeoutMs:config.RENDER_PROCESS_TIMEOUT_MS,profile:renderProfile},logger,undefined,probeBroker);
const captionProcessor=new CaptionJobProcessor(prisma,storage,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,grouping:{maxCueDurationMs:config.CAPTION_MAX_CUE_DURATION_MS,maxCueCharacters:config.CAPTION_MAX_CUE_CHARACTERS,pauseBoundaryMs:config.CAPTION_PAUSE_BOUNDARY_MS,timelineToleranceMs:config.CAPTION_TIMELINE_TOLERANCE_MS},maxArtifactBytes:config.CAPTION_MAX_ARTIFACT_BYTES},logger);
const reframePlanner={targetAspectNumerator:9,targetAspectDenominator:16,sampleIntervalMs:config.REFRAME_SAMPLE_INTERVAL_MS,confidenceThreshold:config.REFRAME_CONFIDENCE_THRESHOLD,smoothingFactor:config.REFRAME_SMOOTHING_FACTOR,deadZoneFraction:config.REFRAME_DEAD_ZONE_FRACTION,maxNormalizedSpeedPerSecond:config.REFRAME_MAX_NORMALIZED_SPEED_PER_SECOND,holdDurationMs:config.REFRAME_HOLD_DURATION_MS,centerReturnFactor:config.REFRAME_CENTER_RETURN_FACTOR,compressionThresholdPixels:config.REFRAME_COMPRESSION_THRESHOLD_PIXELS,maxKeyframeGapMs:config.REFRAME_MAX_KEYFRAME_GAP_MS,maxKeyframesPerMinute:config.REFRAME_MAX_KEYFRAMES_PER_MINUTE,analysisMaxDimension:config.REFRAME_ANALYSIS_MAX_DIMENSION,maxFrames:config.REFRAME_MAX_FRAMES};
const reframeProvider=config.REFRAME_PROVIDER==='local-onnx-face'?new LocalOnnxFaceProvider({modelPath:config.REFRAME_MODEL_PATH,modelSha256:config.REFRAME_MODEL_SHA256,confidenceThreshold:config.REFRAME_DETECTION_CONFIDENCE,maxDetections:config.REFRAME_MAX_DETECTIONS,executionProvider:config.REFRAME_EXECUTION_PROVIDER}):new CenterFallbackFocusProvider();
const reframeProcessor=new ReframeJobProcessor(prisma,storage,reframeProvider,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,ffmpegPath:config.FFMPEG_PATH,tempDir:config.REFRAME_TEMP_DIR,processTimeoutMs:config.REFRAME_PROCESS_TIMEOUT_MS,planner:reframePlanner},logger,undefined,probeBroker);
const compositionProfile=derivedMediaPolicy(config).profile;
const compositionProcessor=new CompositionJobProcessor(prisma,storage,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,ffmpegPath:config.FFMPEG_PATH,ffprobePath:config.FFPROBE_PATH,tempDir:config.FINAL_COMPOSITION_TEMP_DIR,processTimeoutMs:config.FINAL_COMPOSITION_PROCESS_TIMEOUT_MS,profile:compositionProfile},logger,undefined,probeBroker);
const enhancedCompositionProcessor=new EnhancedCompositionJobProcessor(prisma,storage,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,ffmpegPath:config.FFMPEG_PATH,ffprobePath:config.FFPROBE_PATH,tempDir:config.ENHANCED_COMPOSITION_TEMP_DIR,processTimeoutMs:config.FINAL_COMPOSITION_PROCESS_TIMEOUT_MS,encoderThreads:config.ENHANCED_COMPOSITION_ENCODER_THREADS,profile:compositionProfile},logger,undefined,probeBroker);
const clipEditProcessor=new ClipEditJobProcessor(prisma,storage,{workerId:config.WORKER_ID,leaseDurationMs:config.WORKER_LEASE_DURATION_MS,heartbeatIntervalMs:config.WORKER_HEARTBEAT_INTERVAL_MS,ffmpegPath:config.FFMPEG_PATH,ffprobePath:config.FFPROBE_PATH,tempDir:config.ENHANCED_COMPOSITION_TEMP_DIR,processTimeoutMs:config.FINAL_COMPOSITION_PROCESS_TIMEOUT_MS,encoderThreads:config.ENHANCED_COMPOSITION_ENCODER_THREADS,profile:compositionProfile},logger,undefined,probeBroker);
const emailMetrics=new Map<string,number>();
const observeEmail=(entry:EmailDeliveryEvent)=>{const key=`${entry.purpose}:${entry.event}`;emailMetrics.set(key,(emailMetrics.get(key)??0)+1);const record={event:`email.delivery.${entry.event}`,purpose:entry.purpose,attempt:entry.attempt,...(entry.failureCode?{failureCode:entry.failureCode}:{})};if(entry.event==='failure')logger.warn(record,'email delivery failed');else logger.info(record,'email delivery state changed');};
const emailProvider=new SmtpEmailProvider(config),emailProcessor=new EmailDeliveryProcessor(prisma,emailProvider,config,observeEmail),securityNotificationProcessor=new SecurityNotificationProcessor(prisma,emailProvider,config);
const publisher = new OutboxPublisher(prisma, queue, config.RECONCILIATION_INTERVAL_MS);
const worker = new Worker<QueueMessage>(SYNTHETIC_QUEUE, async (job) => job.data.jobType==='EMAIL_DELIVERY'?emailProcessor.process(job.data):job.data.jobType==='SECURITY_NOTIFICATION'?securityNotificationProcessor.process(job.data):job.data.jobType==='MEDIA_URL_IMPORT'?urlImportProcessor.process(job.data):job.data.jobType === 'MEDIA_INGESTION' ? mediaProcessor.process(job.data) : job.data.jobType === 'TRANSCRIPTION' ? transcriptionProcessor.process(job.data) : job.data.jobType === 'CLIP_CANDIDATE_GENERATION' ? candidateProcessor.process(job.data):job.data.jobType==='SEMANTIC_RANKING'?semanticProcessor.process(job.data):job.data.jobType==='FINAL_CLIP_SELECTION'?finalSelectionProcessor.process(job.data):job.data.jobType==='FINAL_CLIP_RENDERING'?renderProcessor.process(job.data):job.data.jobType==='CAPTION_GENERATION'?captionProcessor.process(job.data):job.data.jobType==='VIDEO_REFRAME_PLANNING'?reframeProcessor.process(job.data):job.data.jobType==='FINAL_VIDEO_COMPOSITION'?compositionProcessor.process(job.data):job.data.jobType==='ENHANCED_VIDEO_COMPOSITION'?enhancedCompositionProcessor.process(job.data):job.data.jobType==='CLIP_EDIT_RENDERING'?clipEditProcessor.process(job.data):processor.process(job.data), { connection: redis, concurrency: config.WORKER_CONCURRENCY });
worker.on('failed', (job, error) => logger.error({ queueJobId: job?.id, error: error.message }, 'queue handler failed'));
const reportPeriodicFailure = (entry: {task:string;errorName:string}) => logger.warn({event:'worker.periodic.failure',...entry},'periodic dependency operation failed; next tick will retry');
const publish = periodicTask('outbox.publish',()=>publisher.publishBatch(),reportPeriodicFailure);
const reconcile = periodicTask('outbox.reconcile',()=>publisher.reconcile(),reportPeriodicFailure);
const reconcileEmail = periodicTask('email.reconcile',()=>emailProcessor.reconcile(),reportPeriodicFailure);
const reconcileSecurityEmail = periodicTask('security-email.reconcile',()=>securityNotificationProcessor.reconcile(),reportPeriodicFailure);
const publishTimer = setInterval(() => void publish(), config.OUTBOX_POLL_INTERVAL_MS);
const reconcileTimer = setInterval(() => {void reconcile();void reconcileEmail();void reconcileSecurityEmail();}, config.RECONCILIATION_INTERVAL_MS);
await publisher.reconcile();
logger.info({ workerId: config.WORKER_ID }, 'worker started');

const healthServer=createServer(async(request,response)=>{
  if(request.url==='/health/live'){response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({status:'live'}));return;}
  if(request.url==='/health/ready'){
    try{await Promise.all([prisma.$queryRaw`SELECT 1`,redis.ping(),storage.healthCheck(),assertMediaTools(config.FFMPEG_PATH,config.FFPROBE_PATH),...(probeBroker?[probeBroker.ready(),probeBroker.readyMedia()]:[]),...(config.REFRAME_PROVIDER==='local-onnx-face'?[stat(config.REFRAME_MODEL_PATH)]:[])]);response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({status:'ready'}));}
    catch{response.writeHead(503,{'content-type':'application/json'}).end(JSON.stringify({status:'not-ready'}));}return;
  }
  if(request.url==='/metrics'){
    const authorization=request.headers.authorization,allowed=!config.METRICS_TOKEN||authorization===`Bearer ${config.METRICS_TOKEN}`;
    if(!allowed){response.writeHead(401).end();return;}
    const [waiting,active,delayed,failed]=await Promise.all([queue.getWaitingCount(),queue.getActiveCount(),queue.getDelayedCount(),queue.getFailedCount()]);
    const email=[...emailMetrics].map(([key,value])=>{const[purpose,result]=key.split(':');return `clip_email_delivery_events_total{purpose="${purpose}",result="${result}"} ${value}`;}).join('\n');
    response.writeHead(200,{'content-type':'text/plain; version=0.0.4'}).end(`# Clip worker metrics\nclip_worker_up 1\nclip_worker_active_media_processes ${activeMediaProcessCount()}\nclip_queue_waiting ${waiting}\nclip_queue_active ${active}\nclip_queue_delayed ${delayed}\nclip_queue_failed ${failed}\n${email}\n`);return;
  }
  response.writeHead(404).end();
});
healthServer.listen(config.WORKER_HEALTH_PORT,config.API_HOST);

let shuttingDown=false;
async function shutdown(): Promise<void> {
  if(shuttingDown)return;shuttingDown=true;
  logger.info({workerId:config.WORKER_ID,activeMediaProcesses:activeMediaProcessCount()},'worker shutdown initiated');
  clearInterval(publishTimer); clearInterval(reconcileTimer);
  healthServer.close();
  const graceful=worker.close(false);
  const deadline=new Promise<never>(()=>setTimeout(()=>{logger.warn({workerId:config.WORKER_ID,activeMediaProcesses:activeMediaProcessCount()},'worker shutdown deadline reached; active media aborted for lease recovery');abortActiveMediaProcesses();process.exit(0);},config.SHUTDOWN_GRACE_PERIOD_MS).unref());
  await Promise.race([graceful,deadline]);
  await queue.close(); await redis.quit(); await publisherRedis.quit(); await prisma.$disconnect();
}
process.on('SIGINT', () => void shutdown().then(() => process.exit(0)));
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)));
