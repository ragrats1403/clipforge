import {
  MiddlewareConsumer,
  Module,
  NestModule,
  OnModuleDestroy
} from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { loadConfig } from "@clip/config";
import { createPrismaClient, type PrismaClient } from "@clip/database";
import { S3ObjectStorage } from "@clip/storage";
import { createRedis, createJobQueue } from "@clip/queue";
import { JobsController } from "./jobs.controller.js";
import { JobsService } from "./jobs.service.js";
import { HealthController } from "./health.controller.js";
import {
  AdminGuard,
  DevAuthGuard,
  PendingSessionGuard,
  SessionGuard
} from "./security.js";
import { AuthService } from "./auth.service.js";
import { AuthController } from "./auth.controller.js";
import { MfaService } from "./mfa.service.js";
import { AdminController } from "./admin.controller.js";
import { WorkspacesController } from "./workspaces.controller.js";
import { MediaController } from "./media.controller.js";
import { MediaService } from "./media.service.js";
import { TranscriptionsController } from "./transcriptions.controller.js";
import { TranscriptionsService } from "./transcriptions.service.js";
import { CandidateSetsController } from "./candidate-sets.controller.js";
import { CandidateSetsService } from "./candidate-sets.service.js";
import { SemanticRankingsController } from "./semantic-rankings.controller.js";
import { SemanticRankingsService } from "./semantic-rankings.service.js";
import { FinalSelectionsController } from "./final-selections.controller.js";
import { FinalSelectionsService } from "./final-selections.service.js";
import { ClipRendersController } from "./clip-renders.controller.js";
import { ClipRendersService } from "./clip-renders.service.js";
import { CaptionsController } from "./captions.controller.js";
import { CaptionsService } from "./captions.service.js";
import { ReframesController } from "./reframes.controller.js";
import { ReframesService } from "./reframes.service.js";
import { FinalCompositionsController } from "./final-compositions.controller.js";
import { FinalCompositionsService } from "./final-compositions.service.js";
import { EnhancedCompositionsController } from "./enhanced-compositions.controller.js";
import { EnhancedCompositionsService } from "./enhanced-compositions.service.js";
import { ProjectsController } from "./projects.controller.js";
import { ProjectsService } from "./projects.service.js";
import { ProjectWorkflowOrchestrator } from "./project-workflow-orchestrator.service.js";
import { UsageController } from "./usage.controller.js";
import { UsageService } from "./usage.service.js";
import { ProductionEntryGuard } from "./production-entry.guard.js";
import {
  MetricsRegistry,
  RequestObservabilityMiddleware
} from "./observability.js";
import { ClipEditsController } from "./clip-edits.controller.js";
import { ClipEditsService } from "./clip-edits.service.js";
import { MediaImportsController } from "./media-imports.controller.js";
import { MediaImportsService } from "./media-imports.service.js";
import { MediaUrlProvidersService } from "./media-url-providers.service.js";
import { BillingController } from "./billing.controller.js";
import { BillingService } from "./billing.service.js";
import { CreditService } from "./credit.service.js";
import { StripeTestBillingProvider } from "./billing-provider.js";

const config = loadConfig();
const prisma = createPrismaClient(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
const queue = createJobQueue(redis);
const storage = new S3ObjectStorage({
  endpoint: config.S3_ENDPOINT,
  ...(config.S3_PUBLIC_ENDPOINT
    ? { publicEndpoint: config.S3_PUBLIC_ENDPOINT }
    : {}),
  region: config.S3_REGION,
  bucket: config.S3_BUCKET,
  accessKeyId: config.S3_ACCESS_KEY_ID,
  secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  forcePathStyle: config.S3_FORCE_PATH_STYLE
});

@Module({
  controllers: [
    AdminController,
    BillingController,
    MediaImportsController,
    AuthController,
    WorkspacesController,
    UsageController,
    ProjectsController,
    ClipEditsController,
    JobsController,
    MediaController,
    TranscriptionsController,
    CandidateSetsController,
    SemanticRankingsController,
    FinalSelectionsController,
    ClipRendersController,
    CaptionsController,
    ReframesController,
    FinalCompositionsController,
    EnhancedCompositionsController,
    HealthController
  ],
  providers: [
    AuthService,
    MfaService,
    SessionGuard,
    PendingSessionGuard,
    AdminGuard,
    JobsService,
    UsageService,
    CreditService,
    BillingService,
    ClipEditsService,
    MediaImportsService,
    MediaUrlProvidersService,
    MediaService,
    TranscriptionsService,
    CandidateSetsService,
    SemanticRankingsService,
    FinalSelectionsService,
    ClipRendersService,
    CaptionsService,
    ReframesService,
    FinalCompositionsService,
    EnhancedCompositionsService,
    DevAuthGuard,
    MetricsRegistry,
    RequestObservabilityMiddleware,
    {
      provide: "BILLING_PROVIDER",
      useValue: config.BILLING_ENABLED
        ? new StripeTestBillingProvider(config)
        : null
    },
    {
      provide: ProjectWorkflowOrchestrator,
      inject: [
        "PRISMA",
        "CONFIG",
        TranscriptionsService,
        CandidateSetsService,
        SemanticRankingsService,
        FinalSelectionsService,
        ClipRendersService,
        CaptionsService,
        ReframesService,
        EnhancedCompositionsService,
        UsageService
      ],
      useFactory: (
        db: PrismaClient,
        appConfig: ReturnType<typeof loadConfig>,
        transcriptions: TranscriptionsService,
        candidates: CandidateSetsService,
        rankings: SemanticRankingsService,
        selections: FinalSelectionsService,
        renders: ClipRendersService,
        captions: CaptionsService,
        reframes: ReframesService,
        enhanced: EnhancedCompositionsService,
        usage: UsageService
      ) =>
        new ProjectWorkflowOrchestrator(
          db,
          appConfig,
          transcriptions,
          candidates,
          rankings,
          selections,
          renders,
          captions,
          reframes,
          enhanced,
          usage
        )
    },
    {
      provide: ProjectsService,
      inject: [
        "PRISMA",
        "CONFIG",
        "STORAGE",
        JobsService,
        ProjectWorkflowOrchestrator,
        UsageService,
        CreditService
      ],
      useFactory: (
        db: PrismaClient,
        appConfig: ReturnType<typeof loadConfig>,
        objectStorage: S3ObjectStorage,
        jobs: JobsService,
        orchestrator: ProjectWorkflowOrchestrator,
        usage: UsageService,
        credits: CreditService
      ) =>
        new ProjectsService(
          db,
          appConfig,
          objectStorage,
          jobs,
          orchestrator,
          usage,
          credits
        )
    },
    { provide: "CONFIG", useValue: config },
    { provide: "PRISMA", useValue: prisma },
    { provide: "REDIS", useValue: redis },
    { provide: "QUEUE", useValue: queue },
    { provide: "STORAGE", useValue: storage },
    { provide: APP_GUARD, useClass: ProductionEntryGuard }
  ]
})
export class AppModule implements OnModuleDestroy, NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestObservabilityMiddleware).forRoutes("*");
  }
  async onModuleDestroy(): Promise<void> {
    await queue.close();
    await redis.quit();
    await (prisma as PrismaClient).$disconnect();
  }
}
