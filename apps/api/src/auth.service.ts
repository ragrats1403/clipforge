import { enforceAuthLimit } from "./auth-rate-limit.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import {
  AccountActionPurpose,
  type Prisma,
  type PrismaClient
} from "@clip/database";
import {
  createAccountActionToken,
  DomainError,
  hashAccountActionToken,
  PLAN_CATALOG,
  readAccountActionToken,
  type AccountActionPurposeValue
} from "@clip/shared";
import type { Redis } from "ioredis";
import { hashPassword, verifyPassword } from "./password.js";
import { queueSecurityNotification } from "./security-notifications.js";
const dummyPasswordHash = hashPassword("dummy-password-value");
export const normalizeEmail = (v: string) => v.trim().toLowerCase();
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("REDIS") private readonly redis: Redis,
    @Inject("CONFIG") private readonly config: AppConfig
  ) {}
  private async throttle(
    kind: string,
    ip: string,
    identity: string,
    action = false
  ) {
    await enforceAuthLimit(this.redis, this.config, {
      kind,
      ip,
      account: normalizeEmail(identity),
      attempts: action
        ? this.config.ACCOUNT_ACTION_RATE_LIMIT_MAX_ATTEMPTS
        : this.config.AUTH_RATE_LIMIT_MAX_ATTEMPTS,
      windowSeconds: action
        ? this.config.ACCOUNT_ACTION_RATE_LIMIT_WINDOW_SECONDS
        : this.config.AUTH_RATE_LIMIT_WINDOW_SECONDS
    });
  }
  private validate(input: unknown, name: boolean) {
    if (!input || typeof input !== "object")
      throw new DomainError(
        "AUTH_INPUT_INVALID",
        "Invalid authentication input",
        400
      );
    const b = input as Record<string, unknown>,
      email = typeof b.email === "string" ? b.email.trim() : "",
      password = typeof b.password === "string" ? b.password : "",
      displayName =
        typeof b.displayName === "string" ? b.displayName.trim() : "";
    if (
      email.length < 3 ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 10 ||
      password.length > 256 ||
      (name && (displayName.length < 1 || displayName.length > 100))
    )
      throw new DomainError(
        "AUTH_INPUT_INVALID",
        "Email, password, or display name is invalid",
        400
      );
    return {
      email,
      normalizedEmail: normalizeEmail(email),
      password,
      displayName
    };
  }
  private validPassword(v: unknown) {
    if (typeof v !== "string" || v.length < 10 || v.length > 256)
      throw new DomainError("AUTH_INPUT_INVALID", "Password is invalid", 400);
    return v;
  }
  private async createSession(
    userId: string,
    userAgent: string | undefined,
    client: Prisma.TransactionClient = this.db
  ) {
    const token = randomBytes(32).toString("base64url"),
      expiresAt = new Date(
        Date.now() + this.config.MFA_CHALLENGE_TTL_SECONDS * 1000
      ),
      session = await client.session.create({
        data: {
          userId,
          tokenHash: digest(token),
          expiresAt,
          challengeExpiresAt: expiresAt,
          assurance: "MFA_REQUIRED",
          userAgent: userAgent?.slice(0, 500) ?? null
        }
      });
    return { token, sessionId: session.id, expiresAt };
  }
  private async issue(
    tx: Prisma.TransactionClient,
    user: { id: string; email: string | null },
    purpose: AccountActionPurposeValue,
    ip: string
  ) {
    if (!user.email)
      throw new DomainError(
        "ACCOUNT_EMAIL_UNAVAILABLE",
        "Account email is unavailable",
        409
      );
    const now = new Date(),
      id = randomUUID(),
      expiresAt = new Date(
        now.getTime() +
          (purpose === "EMAIL_VERIFICATION"
            ? this.config.EMAIL_VERIFICATION_TTL_SECONDS
            : this.config.PASSWORD_RESET_TTL_SECONDS) *
            1000
      ),
      token = createAccountActionToken(
        { id, userId: user.id, purpose, expiresAt: expiresAt.toISOString() },
        this.config.ACTION_TOKEN_SIGNING_KEY
      ),
      deliveryId = randomUUID();
    await tx.accountActionToken.updateMany({
      where: {
        userId: user.id,
        purpose: purpose as AccountActionPurpose,
        consumedAt: null,
        revokedAt: null
      },
      data: { revokedAt: now }
    });
    await tx.accountActionToken.create({
      data: {
        id,
        userId: user.id,
        purpose: purpose as AccountActionPurpose,
        tokenHash: hashAccountActionToken(token),
        expiresAt,
        requestedFromIpDigest: digest(ip)
      }
    });
    await tx.emailDelivery.create({
      data: {
        id: deliveryId,
        userId: user.id,
        tokenId: id,
        purpose: purpose as AccountActionPurpose,
        recipientEmail: user.email
      }
    });
    await tx.outboxEvent.create({
      data: {
        aggregateId: deliveryId,
        eventType: "account.email-delivery.queued.v1",
        payload: { deliveryId, userId: user.id, jobType: "EMAIL_DELIVERY" },
        status: "PENDING"
      }
    });
  }
  async register(input: unknown, ip: string, ua: string | undefined) {
    const v = this.validate(input, true);
    await this.throttle("register", ip, v.normalizedEmail);
    const userId = randomUUID(),
      workspaceId = randomUUID(),
      passwordHash = await hashPassword(v.password),
      trial = PLAN_CATALOG.TRIAL;
    const session = await this.db
      .$transaction(async tx => {
        await tx.user.create({
          data: {
            id: userId,
            externalId: `local:${userId}`,
            displayName: v.displayName,
            email: v.email,
            normalizedEmail: v.normalizedEmail,
            passwordHash
          }
        });
        await tx.workspace.create({
          data: {
            id: workspaceId,
            name: "Personal Workspace",
            billingAccount: { create: {} },
            quotaPolicy: {
              create: {
                policyVersion: "plan-trial-v1",
                videoSecondsPerPeriod: null,
                workflowRunsPerPeriod: null,
                finalClipsPerPeriod: null,
                finalOutputSecondsPerPeriod: null,
                editRenderSecondsPerPeriod: null,
                storageBytes: trial.storageBytes,
                maxConcurrentWorkflows: trial.workflowConcurrency,
                maxSourceUploadBytes: trial.maxUploadBytes
              }
            }
          }
        });
        await tx.workspaceMember.create({
          data: { userId, workspaceId, role: "OWNER" }
        });
        await this.issue(
          tx,
          { id: userId, email: v.email },
          "EMAIL_VERIFICATION",
          ip
        );
        return this.createSession(userId, ua, tx);
      })
      .catch(e => {
        if ((e as { code?: string }).code === "P2002")
          throw new DomainError(
            "EMAIL_ALREADY_REGISTERED",
            "An account with this email already exists",
            409
          );
        throw e;
      });
    await this.cleanup();
    this.logger.log({
      event: "auth.registration",
      userId,
      workspaceId,
      result: "success"
    });
    return { ...session, user: await this.safeUser(userId), workspaceId };
  }
  async login(
    input: unknown,
    ip: string,
    ua: string | undefined,
    admin = false
  ) {
    const v = this.validate(input, false);
    await this.throttle("login", ip, v.normalizedEmail);
    const user = await this.db.user.findUnique({
        where: { normalizedEmail: v.normalizedEmail },
        include: { mfaCredential: true }
      }),
      valid = user?.passwordHash
        ? await verifyPassword(user.passwordHash, v.password)
        : await verifyPassword(await dummyPasswordHash, v.password);
    if (!user || !valid || user.disabledAt || (admin && !user.isSystemAdmin))
      throw new DomainError(
        "INVALID_CREDENTIALS",
        "Invalid email or password",
        401
      );
    const session = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
      const current = await tx.user.findUnique({ where: { id: user.id } });
      if (
        !current ||
        current.disabledAt ||
        current.passwordHash !== user.passwordHash ||
        (admin && !current.isSystemAdmin)
      )
        throw new DomainError(
          "INVALID_CREDENTIALS",
          "Invalid email or password",
          401
        );
      return this.createSession(user.id, ua, tx);
    });
    return {
      ...session,
      user: await this.safeUser(user.id),
      next: !user.emailVerifiedAt
        ? "VERIFY_EMAIL"
        : user.mfaCredential?.enrolledAt
          ? "VERIFY_MFA"
          : "SETUP_MFA",
      admin
    };
  }
  async resendVerification(userId: string, ip: string) {
    await this.throttle("verify-resend", ip, userId, true);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, emailVerifiedAt: true, disabledAt: true }
    });
    if (user.disabledAt)
      throw new DomainError("ACCOUNT_DISABLED", "Account is disabled", 403);
    if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    await this.db.$transaction(tx =>
      this.issue(tx, user, "EMAIL_VERIFICATION", ip)
    );
    return { ok: true, alreadyVerified: false };
  }
  async verifyEmail(raw: string, ip = "unknown") {
    await this.throttle("verify-email", ip, digest(raw), true);
    const c = this.parse(raw, "EMAIL_VERIFICATION"),
      now = new Date();
    await this.db.$transaction(async tx => {
      const won = await tx.accountActionToken.updateMany({
        where: {
          id: c.id,
          userId: c.userId,
          purpose: "EMAIL_VERIFICATION",
          tokenHash: hashAccountActionToken(raw),
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now }
        },
        data: { consumedAt: now }
      });
      if (won.count !== 1)
        throw new DomainError(
          "ACTION_TOKEN_INVALID",
          "Verification link is invalid or expired",
          400
        );
      const user = await tx.user.findUnique({ where: { id: c.userId } });
      if (!user || user.disabledAt)
        throw new DomainError(
          "ACTION_TOKEN_INVALID",
          "Verification link is invalid or expired",
          400
        );
      await tx.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: user.emailVerifiedAt ?? now }
      });
      await tx.accountActionToken.updateMany({
        where: {
          userId: user.id,
          purpose: "EMAIL_VERIFICATION",
          id: { not: c.id },
          consumedAt: null,
          revokedAt: null
        },
        data: { revokedAt: now }
      });
    });
    return { ok: true };
  }
  async requestPasswordReset(input: unknown, ip: string) {
    const email =
        typeof input === "object" &&
        input &&
        typeof (input as Record<string, unknown>).email === "string"
          ? String((input as Record<string, unknown>).email)
          : "",
      normalized = normalizeEmail(email);
    await this.throttle("password-reset", ip, normalized, true);
    const user = await this.db.user.findUnique({
      where: { normalizedEmail: normalized },
      select: { id: true, email: true, disabledAt: true }
    });
    if (user && !user.disabledAt)
      await this.db.$transaction(tx =>
        this.issue(tx, user, "PASSWORD_RESET", ip)
      );
    else
      await verifyPassword(
        await dummyPasswordHash,
        "bounded-reset-request-work"
      );
    return {
      message:
        "If an account exists for that email, a reset link has been sent."
    };
  }
  async resetPassword(input: unknown, ip = "unknown") {
    await this.throttle(
      "reset-confirm",
      ip,
      "reset:" +
        digest(
          typeof input === "object" &&
            input &&
            typeof (input as Record<string, unknown>).token === "string"
            ? String((input as Record<string, unknown>).token)
            : ""
        ),
      true
    );
    if (!input || typeof input !== "object")
      throw new DomainError(
        "AUTH_INPUT_INVALID",
        "Invalid password-reset input",
        400
      );
    const b = input as Record<string, unknown>,
      raw = typeof b.token === "string" ? b.token : "",
      password = this.validPassword(b.password),
      c = this.parse(raw, "PASSWORD_RESET"),
      passwordHash = await hashPassword(password),
      now = new Date();
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${c.userId} FOR UPDATE`;
      const won = await tx.accountActionToken.updateMany({
        where: {
          id: c.id,
          userId: c.userId,
          purpose: "PASSWORD_RESET",
          tokenHash: hashAccountActionToken(raw),
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now }
        },
        data: { consumedAt: now }
      });
      if (won.count !== 1)
        throw new DomainError(
          "ACTION_TOKEN_INVALID",
          "Password-reset link is invalid or expired",
          400
        );
      const user = await tx.user.findUnique({ where: { id: c.userId } });
      if (!user || user.disabledAt)
        throw new DomainError(
          "ACTION_TOKEN_INVALID",
          "Password-reset link is invalid or expired",
          400
        );
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.accountActionToken.updateMany({
        where: {
          userId: user.id,
          purpose: "PASSWORD_RESET",
          id: { not: c.id },
          consumedAt: null,
          revokedAt: null
        },
        data: { revokedAt: now }
      });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now }
      });
      await queueSecurityNotification(tx, {
        userId: user.id,
        type: "PASSWORD_RESET",
        idempotencyKey: `password-reset:${c.id}`
      });
    });
    return { ok: true };
  }
  private parse(raw: string, purpose: AccountActionPurposeValue) {
    try {
      const c = readAccountActionToken(
        raw,
        this.config.ACTION_TOKEN_SIGNING_KEY
      );
      if (c.purpose !== purpose || new Date(c.expiresAt) <= new Date())
        throw new Error();
      return c;
    } catch {
      throw new DomainError(
        "ACTION_TOKEN_INVALID",
        "Account-action link is invalid or expired",
        400
      );
    }
  }
  async requireVerified(userId: string | undefined) {
    if (!userId || this.config.AUTH_MODE === "dev") return;
    const u = await this.db.user.findUnique({
      where: { id: userId },
      select: { emailVerifiedAt: true }
    });
    if (!u?.emailVerifiedAt)
      throw new DomainError(
        "EMAIL_VERIFICATION_REQUIRED",
        "Verify your email to continue",
        403
      );
  }
  async authenticate(token: string, allowPending = false) {
    const now = new Date(),
      s = await this.db.session.findUnique({
        where: { tokenHash: digest(token) },
        include: { user: true }
      });
    if (!s || s.revokedAt || s.expiresAt <= now || s.user.disabledAt)
      throw new DomainError(
        s?.expiresAt && s.expiresAt <= now
          ? "SESSION_EXPIRED"
          : "AUTHENTICATION_REQUIRED",
        "Authentication required",
        401
      );
    if (!allowPending && s.assurance === "MFA_REQUIRED")
      throw new DomainError(
        "MFA_REQUIRED",
        "Two-factor authentication is required",
        403
      );
    if (
      s.assurance === "MFA_REQUIRED" &&
      (!s.challengeExpiresAt || s.challengeExpiresAt <= now)
    )
      throw new DomainError(
        "MFA_CHALLENGE_EXPIRED",
        "Authentication challenge expired",
        401
      );
    if (
      now.getTime() - s.lastSeenAt.getTime() >
      this.config.SESSION_LAST_SEEN_INTERVAL_SECONDS * 1000
    )
      await this.db.session.updateMany({
        where: { id: s.id, revokedAt: null, expiresAt: { gt: now } },
        data: { lastSeenAt: now }
      });
    return {
      userId: s.userId,
      sessionId: s.id,
      externalId: s.user.externalId,
      expiresAt: s.expiresAt,
      assurance: s.assurance,
      isSystemAdmin: s.user.isSystemAdmin
    };
  }
  async requireMembership(userId: string, workspaceId: string) {
    const m = await this.db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } }
    });
    if (!m)
      throw new DomainError(
        "WORKSPACE_ACCESS_DENIED",
        "Workspace access denied",
        404
      );
    return m;
  }
  async me(userId: string, sessionId: string) {
    const [s, mfa] = await Promise.all([
      this.db.session.findUnique({ where: { id: sessionId } }),
      this.db.mfaCredential.findUnique({
        where: { userId },
        select: { enrolledAt: true }
      })
    ]);
    return {
      user: await this.safeUser(userId),
      session: {
        id: sessionId,
        expiresAt: s?.expiresAt,
        assurance: s?.assurance
      },
      mfaEnrolled: Boolean(mfa?.enrolledAt),
      workspaces:
        s?.assurance === "MFA_REQUIRED" ? [] : await this.workspaces(userId)
    };
  }
  async logout(id: string) {
    await this.db.session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }
  async logoutAll(userId: string) {
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
      const revoked = await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      if (revoked.count) {
        await tx.securityAuditEvent.create({
          data: { userId, type: "SESSION_REVOKED", metadata: { scope: "all" } }
        });
        await queueSecurityNotification(tx, {
          userId,
          type: "SESSIONS_REVOKED",
          idempotencyKey: `logout-all:${userId}:${randomUUID()}`
        });
      }
    });
  }
  async createWorkspace(userId: string, name: string) {
    const clean = name.trim(),
      trial = PLAN_CATALOG.TRIAL;
    if (clean.length < 1 || clean.length > 100)
      throw new DomainError(
        "WORKSPACE_INPUT_INVALID",
        "Workspace name is invalid",
        400
      );
    return this.db.workspace.create({
      data: {
        name: clean,
        members: { create: { userId, role: "OWNER" } },
        billingAccount: { create: {} },
        quotaPolicy: {
          create: {
            policyVersion: "plan-trial-v1",
            videoSecondsPerPeriod: null,
            workflowRunsPerPeriod: null,
            finalClipsPerPeriod: null,
            finalOutputSecondsPerPeriod: null,
            editRenderSecondsPerPeriod: null,
            storageBytes: trial.storageBytes,
            maxConcurrentWorkflows: trial.workflowConcurrency,
            maxSourceUploadBytes: trial.maxUploadBytes
          }
        }
      }
    });
  }
  async workspaces(userId: string) {
    return this.db.workspaceMember.findMany({
      where: { userId },
      select: {
        role: true,
        workspace: { select: { id: true, name: true, createdAt: true } }
      },
      orderBy: { createdAt: "asc" }
    });
  }
  private safeUser(id: string) {
    return this.db.user.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        email: true,
        displayName: true,
        emailVerifiedAt: true,
        createdAt: true
      }
    });
  }
  private async cleanup() {
    await this.db.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: new Date() } },
          { revokedAt: { lt: new Date(Date.now() - 86_400_000) } }
        ]
      }
    });
  }
}
