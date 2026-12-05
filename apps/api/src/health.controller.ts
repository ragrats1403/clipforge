import {
  Controller,
  Get,
  Headers,
  Inject,
  Res,
  ServiceUnavailableException,
  UnauthorizedException
} from "@nestjs/common";
import type { PrismaClient } from "@clip/database";
import type { ObjectStorageProvider } from "@clip/storage";
import type { Redis } from "ioredis";
import type { Queue } from "bullmq";
import type { Response } from "express";
import type { AppConfig } from "@clip/config";
import { authorizeMetrics, MetricsRegistry } from "./observability.js";

@Controller()
export class HealthController {
  constructor(
    @Inject("PRISMA") private readonly prisma: PrismaClient,
    @Inject("REDIS") private readonly redis: Redis,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider,
    @Inject("QUEUE") private readonly queue: Queue,
    @Inject("CONFIG") private readonly config: AppConfig,
    private readonly metrics: MetricsRegistry
  ) {}
  @Get("health/live") live() {
    return { status: "live" };
  }
  @Get("health") legacyLive() {
    return this.live();
  }
  @Get("health/version") version() {
    return {
      appVersion: this.config.BUILD_VERSION,
      buildCommit: this.config.BUILD_COMMIT,
      buildTimestamp: this.config.BUILD_TIMESTAMP ?? null
    };
  }
  @Get("health/ready") async ready() {
    const checks: Record<string, "ready" | "unavailable"> = {
      postgresql: "unavailable",
      redis: "unavailable",
      objectStorage: "unavailable"
    };
    await Promise.allSettled([
      this.prisma.$queryRaw`SELECT 1`.then(() => {
        checks.postgresql = "ready";
      }),
      this.redis.ping().then(() => {
        checks.redis = "ready";
      }),
      this.storage.healthCheck().then(() => {
        checks.objectStorage = "ready";
      })
    ]);
    if (Object.values(checks).some(value => value !== "ready"))
      throw new ServiceUnavailableException({
        status: "not-ready",
        dependencies: checks
      });
    return { status: "ready", dependencies: checks };
  }
  @Get("ready") legacyReady() {
    return this.ready();
  }
  @Get("metrics") async metricOutput(
    @Headers("authorization") authorization: string | undefined,
    @Res() response: Response
  ) {
    if (!authorizeMetrics(authorization, this.config.METRICS_TOKEN))
      throw new UnauthorizedException();
    const [
      pendingOutbox,
      oldestOutbox,
      waiting,
      active,
      delayed,
      failed,
      jobs,
      workflows,
      emails,
      reservations
    ] = await Promise.all([
      this.prisma.outboxEvent.count({
        where: { status: { in: ["PENDING", "PUBLISHING"] } }
      }),
      this.prisma.outboxEvent.findFirst({
        where: { status: { in: ["PENDING", "PUBLISHING"] } },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true }
      }),
      this.queue.getWaitingCount(),
      this.queue.getActiveCount(),
      this.queue.getDelayedCount(),
      this.queue.getFailedCount(),
      this.prisma.processingJob.groupBy({
        by: ["type", "status"],
        _count: { _all: true }
      }),
      this.prisma.projectWorkflowRun.groupBy({
        by: ["status"],
        _count: { _all: true }
      }),
      this.prisma.emailDelivery.groupBy({
        by: ["purpose", "status"],
        _count: { _all: true }
      }),
      this.prisma.usageReservation.groupBy({
        by: ["metric", "status"],
        _count: { _all: true }
      })
    ]);
    const oldestAge = oldestOutbox
      ? Math.max(0, (Date.now() - oldestOutbox.createdAt.getTime()) / 1000)
      : 0;
    const bounded = [
      ...jobs.map(
        row =>
          `clip_processing_jobs{type="${row.type}",status="${row.status}"} ${row._count._all}`
      ),
      ...workflows.map(
        row => `clip_workflow_runs{status="${row.status}"} ${row._count._all}`
      ),
      ...emails.map(
        row =>
          `clip_email_deliveries{purpose="${row.purpose}",status="${row.status}"} ${row._count._all}`
      ),
      ...reservations.map(
        row =>
          `clip_usage_reservations{metric="${row.metric}",status="${row.status}"} ${row._count._all}`
      )
    ].join("\n");
    response
      .type("text/plain; version=0.0.4")
      .send(
        `${this.metrics.render({ clip_outbox_pending: pendingOutbox, clip_outbox_oldest_pending_age_seconds: oldestAge, 'clip_queue_jobs{queue="jobs",state="waiting"}': waiting, 'clip_queue_jobs{queue="jobs",state="active"}': active, 'clip_queue_jobs{queue="jobs",state="delayed"}': delayed, 'clip_queue_jobs{queue="jobs",state="failed"}': failed })}${bounded}\n`
      );
  }
}
