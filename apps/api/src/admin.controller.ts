import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  UseGuards
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { AppConfig } from "@clip/config";
import type { PrismaClient } from "@clip/database";
import type { Redis } from "ioredis";
import { AuthService } from "./auth.service.js";
import { MfaService } from "./mfa.service.js";
import {
  AdminGuard,
  PendingSessionGuard,
  requireTrustedOrigin,
  type AuthenticatedRequest
} from "./security.js";
@Controller("admin")
export class AdminController {
  constructor(
    @Inject(AuthService) private auth: AuthService,
    @Inject(MfaService) private mfa: MfaService,
    @Inject("CONFIG") private config: AppConfig,
    @Inject("PRISMA") private db: PrismaClient,
    @Inject("REDIS") private redis: Redis
  ) {}
  private cookie(res: Response, token: string, expiresAt: Date) {
    res.cookie(this.config.SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.config.SESSION_COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      expires: expiresAt
    });
  }
  @Post("login") async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown
  ) {
    requireTrustedOrigin(req, this.config);
    const value = await this.auth.login(
      body,
      req.ip ?? "unknown",
      req.header("user-agent"),
      true
    );
    this.cookie(res, value.token, value.expiresAt);
    return { next: value.next };
  }
  @UseGuards(PendingSessionGuard) @Post("verify-2fa") async verify(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown
  ) {
    const b =
      typeof body === "object" && body ? (body as Record<string, unknown>) : {};
    const input = {
      ...(typeof b.code === "string" ? { code: b.code } : {}),
      ...(typeof b.recoveryCode === "string"
        ? { recoveryCode: b.recoveryCode }
        : {})
    };
    const value = await this.mfa.verify(
      req.principal.userId!,
      req.principal.sessionId!,
      input,
      req.ip ?? "unknown",
      true
    );
    this.cookie(res, value.token, value.expiresAt);
    return { ok: true };
  }
  @UseGuards(AdminGuard) @Get() async dashboard(
    @Req() req: AuthenticatedRequest
  ) {
    const now = new Date(),
      recent = new Date(Date.now() - this.config.WORKER_LEASE_DURATION_MS * 2),
      [queued, failed, running, recentFailures, workerHeartbeat, redis] =
        await Promise.all([
          this.db.processingJob.count({ where: { status: "QUEUED" } }),
          this.db.processingJob.count({ where: { status: "FAILED" } }),
          this.db.processingJob.count({ where: { status: "RUNNING" } }),
          this.db.processingJob.findMany({
            where: { status: "FAILED" },
            orderBy: { failedAt: "desc" },
            take: 10,
            select: {
              id: true,
              type: true,
              lastErrorCode: true,
              failedAt: true
            }
          }),
          this.db.jobAttempt.findFirst({
            where: { heartbeatAt: { gte: recent }, status: "RUNNING" },
            orderBy: { heartbeatAt: "desc" },
            select: { workerId: true, heartbeatAt: true }
          }),
          this.redis.ping().catch(() => null)
        ]);
    return {
      administrator: req.principal.externalUserId,
      mfa: req.principal.assurance,
      entitlement: "Unlimited — Internal Admin",
      api: "healthy",
      database: "healthy",
      redis: redis === "PONG" ? "healthy" : "unavailable",
      worker: workerHeartbeat ?? { status: "unavailable" },
      queue: { queued, running, failed },
      recentFailures,
      observedAt: now
    };
  }
}
