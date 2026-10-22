import { createHash } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import {
  Prisma,
  type PrismaClient,
  type UsageMetric,
  type WorkspaceRole,
} from "@clip/database";
import { DomainError } from "@clip/shared";
import type { Principal } from "./security.js";
import { CreditService } from "./credit.service.js";

export const USAGE_ACCOUNTING_VERSION = "usage-accounting-v1";
export const QUOTA_POLICY_VERSION = "workspace-quota-policy-v1";
type Tx = Prisma.TransactionClient;
type ReservationInput = {
  metric: UsageMetric;
  quantity: bigint;
  sourceType: string;
  sourceId: string;
  idempotencyKey: string;
  expiresAt: Date;
};

export function utcUsagePeriod(at = new Date()) {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  return {
    periodStart: start,
    periodEnd: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)),
  };
}
export function usageIdempotencyKey(
  metric: UsageMetric,
  sourceType: string,
  sourceId: string,
) {
  return createHash("sha256")
    .update(`${USAGE_ACCOUNTING_VERSION}|${metric}|${sourceType}|${sourceId}`)
    .digest("hex");
}
const value = (item: bigint | null) => (item === null ? null : item.toString());

@Injectable()
export class UsageService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(CreditService) private readonly credits?: CreditService,
  ) {}
  private defaults() {
    return {
      policyVersion: QUOTA_POLICY_VERSION,
      videoSecondsPerPeriod: BigInt(this.config.USAGE_VIDEO_SECONDS_PER_PERIOD),
      workflowRunsPerPeriod: BigInt(this.config.USAGE_WORKFLOW_RUNS_PER_PERIOD),
      finalClipsPerPeriod: BigInt(this.config.USAGE_FINAL_CLIPS_PER_PERIOD),
      finalOutputSecondsPerPeriod: BigInt(
        this.config.USAGE_FINAL_OUTPUT_SECONDS_PER_PERIOD,
      ),
      editRenderSecondsPerPeriod: BigInt(
        this.config.USAGE_EDIT_RENDER_SECONDS_PER_PERIOD,
      ),
      storageBytes: BigInt(this.config.USAGE_STORAGE_BYTES),
      maxConcurrentWorkflows: this.config.USAGE_MAX_CONCURRENT_WORKFLOWS,
      maxSourceUploadBytes: BigInt(this.config.USAGE_MAX_SOURCE_UPLOAD_BYTES),
    };
  }
  async member(p: Principal): Promise<WorkspaceRole> {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId },
      },
      select: { role: true },
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row.role;
  }
  async lock(tx: Tx, workspaceId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
  }
  async policy(tx: Tx, workspaceId: string) {
    return tx.workspaceQuotaPolicy.upsert({
      where: { workspaceId },
      update: {},
      create: { workspaceId, ...this.defaults() },
    });
  }
  private async storageUsed(tx: Tx, workspaceId: string) {
    const [sources, artifacts] = await Promise.all([
      tx.videoAsset.aggregate({
        where: {
          workspaceId,
          status: { not: "DELETED" },
          sizeBytes: { not: null },
        },
        _sum: { sizeBytes: true },
      }),
      tx.artifact.aggregate({
        where: { workspaceId },
        _sum: { sizeBytes: true },
      }),
    ]);
    return (sources._sum.sizeBytes ?? 0n) + (artifacts._sum.sizeBytes ?? 0n);
  }
  private limit(
    policy: Awaited<ReturnType<UsageService["policy"]>>,
    metric: UsageMetric,
  ) {
    return metric === "VIDEO_SECONDS_PROCESSED"
      ? policy.videoSecondsPerPeriod
      : metric === "WORKFLOW_RUNS"
        ? policy.workflowRunsPerPeriod
        : metric === "FINAL_CLIPS_GENERATED"
          ? policy.finalClipsPerPeriod
          : metric === "FINAL_OUTPUT_SECONDS"
            ? policy.finalOutputSecondsPerPeriod
            : metric === "EDIT_RENDER_SECONDS"
              ? policy.editRenderSecondsPerPeriod
              : policy.storageBytes;
  }
  private used(
    period: {
      videoSecondsProcessed: bigint;
      workflowRuns: bigint;
      finalClipsGenerated: bigint;
      finalOutputSeconds: bigint;
      editRenderSeconds: bigint;
    } | null,
    metric: UsageMetric,
  ) {
    if (metric === "VIDEO_SECONDS_PROCESSED")
      return period?.videoSecondsProcessed ?? 0n;
    if (metric === "WORKFLOW_RUNS") return period?.workflowRuns ?? 0n;
    if (metric === "FINAL_CLIPS_GENERATED")
      return period?.finalClipsGenerated ?? 0n;
    if (metric === "FINAL_OUTPUT_SECONDS")
      return period?.finalOutputSeconds ?? 0n;
    if (metric === "EDIT_RENDER_SECONDS")
      return period?.editRenderSeconds ?? 0n;
    return 0n;
  }
  async reserve(tx: Tx, workspaceId: string, inputs: ReservationInput[]) {
    await this.lock(tx, workspaceId);
    const now = new Date(),
      { periodStart, periodEnd } = utcUsagePeriod(now),
      policy = await this.policy(tx, workspaceId),
      period = await tx.workspaceUsagePeriod.findUnique({
        where: { workspaceId_periodStart: { workspaceId, periodStart } },
      });
    await tx.usageReservation.updateMany({
      where: { workspaceId, status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED", releasedAt: now },
    });
    for (const input of inputs) {
      const existing = await tx.usageReservation.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) continue;
      const used =
          input.metric === "STORAGE_BYTES"
            ? await this.storageUsed(tx, workspaceId)
            : this.used(period, input.metric),
        reserved =
          (
            await tx.usageReservation.aggregate({
              where: { workspaceId, metric: input.metric, status: "ACTIVE" },
              _sum: { quantity: true },
            })
          )._sum.quantity ?? 0n,
        limit = this.limit(policy, input.metric);
      if (limit !== null && used + reserved + input.quantity > limit)
        throw new DomainError(
          "QUOTA_EXCEEDED",
          "Workspace quota exceeded",
          429,
          {
            metric: input.metric,
            used: used.toString(),
            reserved: reserved.toString(),
            requested: input.quantity.toString(),
            limit: limit.toString(),
            remaining: (limit > used + reserved
              ? limit - used - reserved
              : 0n
            ).toString(),
            periodEnd: periodEnd.toISOString(),
          },
        );
      await tx.usageReservation.create({ data: { workspaceId, ...input } });
    }
  }
  async reserveUpload(workspaceId: string, assetId: string, bytes: bigint) {
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      const policy = await this.policy(tx, workspaceId);
      if (
        policy.maxSourceUploadBytes !== null &&
        bytes > policy.maxSourceUploadBytes
      )
        throw new DomainError(
          "SOURCE_UPLOAD_LIMIT_EXCEEDED",
          "Source upload exceeds workspace file limit",
          413,
          {
            metric: "MAX_SOURCE_UPLOAD_BYTES",
            requested: bytes.toString(),
            limit: policy.maxSourceUploadBytes.toString(),
          },
        );
      await this.reserve(tx, workspaceId, [
        {
          metric: "STORAGE_BYTES",
          quantity: bytes,
          sourceType: "VIDEO_ASSET",
          sourceId: assetId,
          idempotencyKey: `upload:${assetId}`,
          expiresAt: new Date(
            Date.now() +
              this.config.USAGE_UPLOAD_RESERVATION_TTL_SECONDS * 1000,
          ),
        },
      ]);
    });
  }
  async reserveImport(workspaceId: string, importId: string, bytes: bigint) {
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      const policy = await this.policy(tx, workspaceId);
      // A URL import has no trustworthy size before the worker connects. Reserve
      // the smaller of the deployment ceiling and the workspace's per-source
      // allowance, then make the worker enforce that exact reservation while it
      // streams. Reserving the deployment ceiling unconditionally made every
      // Trial import fail when its legitimate 500 MB plan cap was below the
      // 500 MiB infrastructure cap.
      const effectiveBytes =
        policy.maxSourceUploadBytes === null
          ? bytes
          : policy.maxSourceUploadBytes < bytes
            ? policy.maxSourceUploadBytes
            : bytes;
      await this.reserve(tx, workspaceId, [
        {
          metric: "STORAGE_BYTES",
          quantity: effectiveBytes,
          sourceType: "MEDIA_IMPORT",
          sourceId: importId,
          idempotencyKey: `url-import:${importId}`,
          expiresAt: new Date(
            Date.now() +
              this.config.USAGE_UPLOAD_RESERVATION_TTL_SECONDS * 1000,
          ),
        },
      ]);
      return effectiveBytes;
    });
  }
  async releaseSource(
    sourceType: string,
    sourceId: string,
    status: "RELEASED" | "EXPIRED" = "RELEASED",
  ) {
    await this.db.usageReservation.updateMany({
      where: { sourceType, sourceId, status: "ACTIVE" },
      data: { status, releasedAt: new Date() },
    });
    await this.credits?.release(sourceType, sourceId);
  }
  async settleUpload(assetId: string, actualBytes: bigint) {
    await this.db.usageReservation.updateMany({
      where: { sourceType: "VIDEO_ASSET", sourceId: assetId, status: "ACTIVE" },
      data: { status: "SETTLED", quantity: actualBytes, settledAt: new Date() },
    });
  }
  async settleWorkflow(runId: string) {
    await this.db.$transaction(async (tx) => {
      const run = await tx.projectWorkflowRun.findUnique({
        where: { id: runId },
      });
      if (!run) return;
      await this.lock(tx, run.workspaceId);
      const reservations = await tx.usageReservation.findMany({
        where: {
          sourceType: "PROJECT_WORKFLOW_RUN",
          sourceId: runId,
          status: "ACTIVE",
        },
      });
      for (const reservation of reservations) {
        await this.meter(
          tx,
          run.workspaceId,
          reservation.metric,
          reservation.quantity,
          "PROJECT_WORKFLOW_RUN",
          runId,
        );
        await tx.usageReservation.update({
          where: { id: reservation.id },
          data: { status: "SETTLED", settledAt: new Date() },
        });
      }
    });
    await this.credits?.settle("PROJECT_WORKFLOW_RUN", runId);
  }
  async ensureWorkflowDuration(runId: string) {
    await this.db.$transaction(async (tx) => {
      const run = await tx.projectWorkflowRun.findUniqueOrThrow({
          where: { id: runId },
        }),
        metadata = await tx.mediaMetadata.findFirst({
          where: { videoAssetId: run.sourceVideoAssetId },
          orderBy: { createdAt: "desc" },
        });
      if (!metadata || metadata.durationMs <= 0n)
        throw new DomainError(
          "PROJECT_SOURCE_NOT_PROCESSABLE",
          "Verified source duration is unavailable",
          409,
        );
      await this.reserve(tx, run.workspaceId, [
        {
          metric: "VIDEO_SECONDS_PROCESSED",
          quantity: BigInt(Math.ceil(Number(metadata.durationMs) / 1000)),
          sourceType: "PROJECT_WORKFLOW_RUN",
          sourceId: runId,
          idempotencyKey: `workflow:${runId}:seconds`,
          expiresAt: new Date(
            Date.now() +
              this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS * 1000,
          ),
        },
      ]);
    });
  }
  async meterOutput(
    workspaceId: string,
    workflowClipId: string,
    enhancedCompositionSetId: string,
    durationMs: number,
  ) {
    await this.db.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      await this.meter(
        tx,
        workspaceId,
        "FINAL_CLIPS_GENERATED",
        1n,
        "PROJECT_WORKFLOW_CLIP",
        workflowClipId,
      );
      await this.meter(
        tx,
        workspaceId,
        "FINAL_OUTPUT_SECONDS",
        BigInt(Math.ceil(durationMs / 1000)),
        "ENHANCED_COMPOSITION_SET",
        enhancedCompositionSetId,
      );
    });
  }
  async settleEditRender(
    workspaceId: string,
    renderId: string,
    durationMs: number,
  ) {
    await this.db.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      await this.meter(
        tx,
        workspaceId,
        "EDIT_RENDER_SECONDS",
        BigInt(Math.ceil(durationMs / 1000)),
        "CLIP_EDIT_RENDER",
        renderId,
      );
      await tx.usageReservation.updateMany({
        where: {
          sourceType: "CLIP_EDIT_RENDER",
          sourceId: renderId,
          status: "ACTIVE",
        },
        data: { status: "SETTLED", settledAt: new Date() },
      });
    });
    await this.credits?.settle("CLIP_EDIT_RENDER", renderId);
  }
  async meter(
    tx: Tx,
    workspaceId: string,
    metric: UsageMetric,
    quantity: bigint,
    sourceType: string,
    sourceId: string,
  ) {
    const now = new Date(),
      { periodStart, periodEnd } = utcUsagePeriod(now),
      idempotencyKey = usageIdempotencyKey(metric, sourceType, sourceId),
      inserted = await tx.usageEvent.createMany({
        data: [
          {
            workspaceId,
            metric,
            quantity,
            unit:
              metric === "STORAGE_BYTES"
                ? "bytes"
                : metric.includes("SECONDS")
                  ? "seconds"
                  : "count",
            periodStart: metric === "STORAGE_BYTES" ? null : periodStart,
            sourceType,
            sourceId,
            idempotencyKey,
            accountingVersion: USAGE_ACCOUNTING_VERSION,
            occurredAt: now,
          },
        ],
        skipDuplicates: true,
      });
    if (!inserted.count) return false;
    if (metric !== "STORAGE_BYTES") {
      const data =
        metric === "VIDEO_SECONDS_PROCESSED"
          ? { videoSecondsProcessed: { increment: quantity } }
          : metric === "WORKFLOW_RUNS"
            ? { workflowRuns: { increment: quantity } }
            : metric === "FINAL_CLIPS_GENERATED"
              ? { finalClipsGenerated: { increment: quantity } }
              : metric === "FINAL_OUTPUT_SECONDS"
                ? { finalOutputSeconds: { increment: quantity } }
                : { editRenderSeconds: { increment: quantity } };
      await tx.workspaceUsagePeriod.upsert({
        where: { workspaceId_periodStart: { workspaceId, periodStart } },
        create: {
          workspaceId,
          periodStart,
          periodEnd,
          ...(metric === "VIDEO_SECONDS_PROCESSED"
            ? { videoSecondsProcessed: quantity }
            : metric === "WORKFLOW_RUNS"
              ? { workflowRuns: quantity }
              : metric === "FINAL_CLIPS_GENERATED"
                ? { finalClipsGenerated: quantity }
                : metric === "FINAL_OUTPUT_SECONDS"
                  ? { finalOutputSeconds: quantity }
                  : { editRenderSeconds: quantity }),
        },
        update: data,
      });
    }
    return true;
  }
  async usage(p: Principal, workspaceId = p.workspaceId) {
    if (workspaceId !== p.workspaceId)
      throw new NotFoundException("Resource not found");
    await this.member(p);
    return this.read(p.workspaceId);
  }
  async read(workspaceId: string) {
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      const now = new Date(),
        { periodStart, periodEnd } = utcUsagePeriod(now),
        policy = await this.policy(tx, workspaceId),
        period = await tx.workspaceUsagePeriod.findUnique({
          where: { workspaceId_periodStart: { workspaceId, periodStart } },
        }),
        storage = await this.storageUsed(tx, workspaceId),
        reservedRows = await tx.usageReservation.groupBy({
          by: ["metric"],
          where: { workspaceId, status: "ACTIVE", expiresAt: { gt: now } },
          _sum: { quantity: true },
        }),
        active = await tx.projectWorkflowRun.count({
          where: {
            workspaceId,
            status: { in: ["QUEUED", "RUNNING", "WAITING"] },
          },
        });
      const reserved = (metric: UsageMetric) =>
          reservedRows.find((row) => row.metric === metric)?._sum.quantity ??
          0n,
        entry = (metric: UsageMetric, used: bigint, limit: bigint | null) => ({
          used: used.toString(),
          reserved: reserved(metric).toString(),
          limit: value(limit),
          remaining:
            limit === null
              ? null
              : (limit > used + reserved(metric)
                  ? limit - used - reserved(metric)
                  : 0n
                ).toString(),
        });
      return {
        accountingVersion: USAGE_ACCOUNTING_VERSION,
        periodStart,
        periodEnd,
        usage: {
          videoSecondsProcessed: entry(
            "VIDEO_SECONDS_PROCESSED",
            period?.videoSecondsProcessed ?? 0n,
            policy.videoSecondsPerPeriod,
          ),
          workflowRuns: entry(
            "WORKFLOW_RUNS",
            period?.workflowRuns ?? 0n,
            policy.workflowRunsPerPeriod,
          ),
          finalClipsGenerated: entry(
            "FINAL_CLIPS_GENERATED",
            period?.finalClipsGenerated ?? 0n,
            policy.finalClipsPerPeriod,
          ),
          finalOutputSeconds: entry(
            "FINAL_OUTPUT_SECONDS",
            period?.finalOutputSeconds ?? 0n,
            policy.finalOutputSecondsPerPeriod,
          ),
          editRenderSeconds: entry(
            "EDIT_RENDER_SECONDS",
            period?.editRenderSeconds ?? 0n,
            policy.editRenderSecondsPerPeriod,
          ),
          storageBytes: entry("STORAGE_BYTES", storage, policy.storageBytes),
        },
        activeWorkflows: active,
        maxConcurrentWorkflows: policy.maxConcurrentWorkflows,
        maxSourceUploadBytes: value(policy.maxSourceUploadBytes),
        policyVersion: policy.policyVersion,
      };
    });
  }
  async periods(p: Principal, workspaceId = p.workspaceId, limit = 12) {
    if (workspaceId !== p.workspaceId)
      throw new NotFoundException("Resource not found");
    await this.member(p);
    return this.db.workspaceUsagePeriod
      .findMany({
        where: { workspaceId: p.workspaceId },
        orderBy: { periodStart: "desc" },
        take: Math.min(Math.max(limit, 1), 24),
      })
      .then((rows) =>
        rows.map((row) =>
          JSON.parse(
            JSON.stringify(row, (_k, v) =>
              typeof v === "bigint" ? v.toString() : v,
            ),
          ),
        ),
      );
  }
  async reconcile() {
    const now = new Date(),
      expired = await this.db.usageReservation.findMany({
        where: { status: "ACTIVE", expiresAt: { lte: now } },
        take: 100,
      });
    for (const row of expired) {
      if (row.sourceType === "PROJECT_WORKFLOW_RUN") {
        const run = await this.db.projectWorkflowRun.findUnique({
            where: { id: row.sourceId },
          }),
          asset = run
            ? await this.db.videoAsset.findUnique({
                where: { id: run.sourceVideoAssetId },
              })
            : null;
        if (run && asset?.status === "READY") await this.settleWorkflow(run.id);
        else await this.releaseSource(row.sourceType, row.sourceId, "EXPIRED");
      } else await this.releaseSource(row.sourceType, row.sourceId, "EXPIRED");
    }
  }
}
