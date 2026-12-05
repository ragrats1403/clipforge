import { enforceAuthLimit } from "./auth-rate-limit.js";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient } from "@clip/database";
import { DomainError } from "@clip/shared";
import type { Redis } from "ioredis";
import QRCode from "qrcode";
import { verifyPassword } from "./password.js";
import { queueSecurityNotification } from "./security-notifications.js";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
function base32(data: Buffer) {
  let bits = "",
    out = "";
  for (const b of data) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5)
    out += alphabet[Number.parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}
function decode32(value: string) {
  let bits = "";
  for (const c of value.replace(/=+$/, "").toUpperCase()) {
    const i = alphabet.indexOf(c);
    if (i < 0) throw new Error("invalid base32");
    bits += i.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function otp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", decode32(secret)).update(counter).digest(),
    offset = hash[19]! & 15,
    value = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return value.toString().padStart(6, "0");
}

@Injectable()
export class MfaService {
  private readonly logger = new Logger(MfaService.name);
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("REDIS") private readonly redis: Redis,
    @Inject("CONFIG") private readonly config: AppConfig
  ) {}

  // Serialize account security mutations and revalidate the originating session after
  // acquiring the account lock. Nested transaction callbacks share this transaction.
  private async atomic<T>(
    userId: string,
    sessionId: string | undefined,
    action: (service: MfaService) => Promise<T>,
    failureIp?: string
  ): Promise<T> {
    return this.db
      .$transaction(
        async tx => {
          await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId} FOR UPDATE`;
          const user = await tx.user.findUnique({ where: { id: userId } });
          if (!user || user.disabledAt)
            throw new DomainError(
              "AUTHENTICATION_REQUIRED",
              "Authentication required",
              401
            );
          if (sessionId) {
            const session = await tx.session.findFirst({
              where: {
                id: sessionId,
                userId,
                revokedAt: null,
                expiresAt: { gt: new Date() }
              }
            });
            if (
              !session ||
              (session.assurance === "MFA_REQUIRED" &&
                (!session.challengeExpiresAt ||
                  session.challengeExpiresAt <= new Date()))
            )
              throw new DomainError(
                "AUTHENTICATION_REQUIRED",
                "Authentication required",
                401
              );
          }
          const scoped = new Proxy(tx, {
            get(target, property) {
              if (property === "$transaction")
                return (callback: (client: typeof tx) => Promise<unknown>) =>
                  callback(tx);
              return Reflect.get(target, property);
            }
          }) as unknown as PrismaClient;
          return action(new MfaService(scoped, this.redis, this.config));
        },
        { timeout: 15000 }
      )
      .catch(async error => {
        // A rejected security mutation rolls back; persist its failure audit separately.
        if (
          failureIp &&
          error instanceof DomainError &&
          ["MFA_CODE_INVALID", "MFA_CODE_REPLAYED", "STEP_UP_INVALID"].includes(
            error.code
          )
        )
          await this.audit(userId, "MFA_FAILED", failureIp);
        throw error;
      });
  }
  async begin(userId: string, ip = "unknown") {
    await this.throttleRequest(userId, ip, "enrollment");
    return this.atomic(userId, undefined, s => s.beginLocked(userId));
  }
  async confirmEnrollment(
    ...args: Parameters<MfaService["confirmEnrollmentLocked"]>
  ) {
    return this.atomic(
      args[0],
      args[1],
      s => s.confirmEnrollmentLocked(...args),
      args[3]
    );
  }
  async verify(...args: Parameters<MfaService["verifyLocked"]>) {
    return this.atomic(args[0], args[1], s => s.verifyLocked(...args), args[3]);
  }
  async stepUp(...args: Parameters<MfaService["stepUpLocked"]>) {
    return this.atomic(args[0], args[1], s => s.stepUpLocked(...args), args[4]);
  }
  async regenerateRecoveryCodes(
    ...args: Parameters<MfaService["regenerateRecoveryCodesLocked"]>
  ) {
    return this.atomic(args[0], args[1], s =>
      s.regenerateRecoveryCodesLocked(...args)
    );
  }
  async startReplacement(userId: string, sessionId: string, ip = "unknown") {
    await this.throttleRequest(userId, ip, "replacement");
    return this.atomic(userId, sessionId, s =>
      s.startReplacementLocked(userId, sessionId)
    );
  }
  async confirmReplacement(
    ...args: Parameters<MfaService["confirmReplacementLocked"]>
  ) {
    return this.atomic(
      args[0],
      args[1],
      s => s.confirmReplacementLocked(...args),
      args[3]
    );
  }
  async revokeSession(...args: Parameters<MfaService["revokeSessionLocked"]>) {
    return this.atomic(args[0], args[1], s => s.revokeSessionLocked(...args));
  }
  private key(version = this.config.MFA_KEY_VERSION) {
    if (version === this.config.MFA_KEY_VERSION)
      return Buffer.from(this.config.MFA_ENCRYPTION_KEY, "base64");
    const entry = this.config.MFA_DECRYPTION_KEYS?.split(",")
      .map(v => v.split(":", 2))
      .find(([v]) => v === version);
    if (!entry?.[1])
      throw new DomainError(
        "MFA_KEY_UNAVAILABLE",
        "Required MFA decryption key is unavailable",
        503
      );
    return Buffer.from(entry[1], "base64");
  }
  private encrypt(secret: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key(), iv),
      body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]),
      tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, body]).toString("base64");
  }
  private decrypt(value: string, version = this.config.MFA_KEY_VERSION) {
    const raw = Buffer.from(value, "base64");
    if (raw.length < 29)
      throw new DomainError(
        "MFA_CIPHERTEXT_INVALID",
        "Authenticator data is unavailable",
        503
      );
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key(version),
      raw.subarray(0, 12),
      { authTagLength: 16 }
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final()
    ]).toString("utf8");
  }
  private async throttle(userId: string, ip: string) {
    await enforceAuthLimit(this.redis, this.config, {
      kind: "mfa-verification",
      account: userId,
      ip,
      attempts: this.config.MFA_RATE_LIMIT_MAX_ATTEMPTS,
      windowSeconds: this.config.MFA_RATE_LIMIT_WINDOW_SECONDS
    });
  }
  private async throttleRequest(userId: string, ip: string, kind: string) {
    await enforceAuthLimit(this.redis, this.config, {
      kind: `mfa-${kind}-request`,
      account: userId,
      ip,
      attempts: 5,
      windowSeconds: 300,
      cooldownSeconds: 30
    });
  }
  private async audit(
    userId: string,
    type:
      | "MFA_ENROLLED"
      | "MFA_VERIFIED"
      | "MFA_FAILED"
      | "MFA_RECOVERY_USED"
      | "MFA_RECOVERY_REGENERATED"
      | "ADMIN_LOGIN",
    ip: string
  ) {
    await this.db.securityAuditEvent.create({
      data: { userId, type, ipDigest: digest(ip) }
    });
  }
  private async beginLocked(userId: string) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, emailVerifiedAt: true, mfaCredential: true }
    });
    if (!user.emailVerifiedAt)
      throw new DomainError(
        "EMAIL_VERIFICATION_REQUIRED",
        "Verify your email before setting up two-factor authentication",
        403
      );
    if (user.mfaCredential?.enrolledAt)
      throw new DomainError(
        "MFA_ALREADY_ENROLLED",
        "Authenticator is already enrolled",
        409
      );
    const secret = base32(randomBytes(20));
    await this.db.mfaCredential.upsert({
      where: { userId },
      create: {
        userId,
        encryptedSecret: this.encrypt(secret),
        keyVersion: this.config.MFA_KEY_VERSION
      },
      update: {
        encryptedSecret: this.encrypt(secret),
        keyVersion: this.config.MFA_KEY_VERSION,
        lastAcceptedStep: null
      }
    });
    const label = encodeURIComponent(
        `${this.config.PRODUCT_NAME}:${user.email ?? userId}`
      ),
      issuer = encodeURIComponent(this.config.PRODUCT_NAME),
      uri = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
    return {
      manualKey: secret,
      qrCodeDataUrl: await QRCode.toDataURL(uri, {
        errorCorrectionLevel: "M",
        margin: 1
      }),
      periodSeconds: 30,
      digits: 6
    };
  }
  private verifyCode(secret: string, code: string, last: bigint | null) {
    if (!/^\d{6}$/.test(code)) return null;
    const now = Math.floor(Date.now() / 30_000);
    for (const step of [now - 1, now, now + 1]) {
      const expected = Buffer.from(otp(secret, step)),
        actual = Buffer.from(code);
      if (
        expected.length === actual.length &&
        timingSafeEqual(expected, actual) &&
        (!last || BigInt(step) > last)
      )
        return BigInt(step);
    }
    return null;
  }
  private recoveryCodes() {
    return Array.from(
      { length: 10 },
      () =>
        `${randomBytes(4).toString("hex").toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`
    );
  }
  private async rotate(userId: string, sessionId: string, admin: boolean) {
    const token = randomBytes(32).toString("base64url"),
      expiresAt = new Date(Date.now() + this.config.SESSION_TTL_SECONDS * 1000);
    await this.db.$transaction(async tx => {
      const revoked = await tx.session.updateMany({
        where: {
          id: sessionId,
          userId,
          revokedAt: null,
          expiresAt: { gt: new Date() }
        },
        data: { revokedAt: new Date() }
      });
      if (revoked.count !== 1)
        throw new DomainError(
          "AUTHENTICATION_REQUIRED",
          "Authentication required",
          401
        );
      await tx.session.create({
        data: {
          userId,
          tokenHash: digest(token),
          expiresAt,
          assurance: admin ? "ADMIN_MFA_VERIFIED" : "MFA_VERIFIED"
        }
      });
    });
    return { token, expiresAt };
  }
  private async confirmEnrollmentLocked(
    userId: string,
    sessionId: string,
    code: string,
    ip: string
  ) {
    await this.throttle(userId, ip);
    const row = await this.db.mfaCredential.findUnique({ where: { userId } });
    if (!row || row.enrolledAt)
      throw new DomainError(
        "MFA_ENROLLMENT_INVALID",
        "Authenticator enrollment is unavailable",
        409
      );
    const step = this.verifyCode(
      this.decrypt(row.encryptedSecret, row.keyVersion),
      code,
      row.lastAcceptedStep
    );
    if (step === null) {
      await this.audit(userId, "MFA_FAILED", ip);
      throw new DomainError(
        "MFA_CODE_INVALID",
        "Authenticator code is invalid or expired",
        401
      );
    }
    const codes = this.recoveryCodes(),
      user = await this.db.user.findUniqueOrThrow({
        where: { id: userId },
        select: { isSystemAdmin: true }
      });
    await this.db.$transaction(async tx => {
      await tx.mfaCredential.update({
        where: { userId },
        data: { enrolledAt: new Date(), lastAcceptedStep: step }
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.mfaRecoveryCode.createMany({
        data: codes.map(value => ({ userId, codeHash: digest(value) }))
      });
      await tx.securityAuditEvent.create({
        data: { userId, type: "MFA_ENROLLED", ipDigest: digest(ip) }
      });
      await queueSecurityNotification(tx, {
        userId,
        type: "MFA_ENROLLED",
        idempotencyKey: `mfa-enrolled:${userId}`
      });
    });
    return {
      ...(await this.rotate(userId, sessionId, user.isSystemAdmin)),
      recoveryCodes: codes,
      isAdmin: user.isSystemAdmin
    };
  }
  private async verifyLocked(
    userId: string,
    sessionId: string,
    input: { code?: string; recoveryCode?: string },
    ip: string,
    adminLogin = false
  ) {
    await this.throttle(userId, ip);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { isSystemAdmin: true, mfaCredential: true }
    });
    if (adminLogin && !user.isSystemAdmin)
      throw new DomainError(
        "ADMIN_ACCESS_DENIED",
        "Administrator access denied",
        403
      );
    if (!user.mfaCredential?.enrolledAt)
      throw new DomainError(
        "MFA_ENROLLMENT_REQUIRED",
        "Authenticator enrollment is required",
        403
      );
    if (input.recoveryCode) {
      const hash = digest(input.recoveryCode.trim().toUpperCase()),
        won = await this.db.mfaRecoveryCode.updateMany({
          where: { userId, codeHash: hash, consumedAt: null },
          data: { consumedAt: new Date() }
        });
      if (won.count !== 1) {
        await this.audit(userId, "MFA_FAILED", ip);
        throw new DomainError(
          "MFA_CODE_INVALID",
          "Verification code is invalid",
          401
        );
      }
      await this.audit(userId, "MFA_RECOVERY_USED", ip);
    } else {
      const step = this.verifyCode(
        this.decrypt(
          user.mfaCredential.encryptedSecret,
          user.mfaCredential.keyVersion
        ),
        input.code ?? "",
        user.mfaCredential.lastAcceptedStep
      );
      if (step === null) {
        await this.audit(userId, "MFA_FAILED", ip);
        throw new DomainError(
          "MFA_CODE_INVALID",
          "Authenticator code is invalid or expired",
          401
        );
      }
      const won = await this.db.mfaCredential.updateMany({
        where: {
          userId,
          lastAcceptedStep: user.mfaCredential.lastAcceptedStep
        },
        data: { lastAcceptedStep: step }
      });
      if (won.count !== 1)
        throw new DomainError(
          "MFA_CODE_REPLAYED",
          "Authenticator code was already used",
          401
        );
      await this.audit(userId, "MFA_VERIFIED", ip);
    }
    const rotated = await this.rotate(userId, sessionId, adminLogin);
    if (adminLogin) await this.audit(userId, "ADMIN_LOGIN", ip);
    return rotated;
  }
  async security(userId: string, currentSessionId?: string) {
    const [credential, sessions, events, codes] = await Promise.all([
      this.db.mfaCredential.findUnique({
        where: { userId },
        select: { enrolledAt: true }
      }),
      this.db.session.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: {
          id: true,
          createdAt: true,
          lastSeenAt: true,
          expiresAt: true,
          userAgent: true,
          assurance: true
        }
      }),
      this.db.securityAuditEvent.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { type: true, createdAt: true }
      }),
      this.db.mfaRecoveryCode.count({ where: { userId, consumedAt: null } })
    ]);
    return {
      mfaEnabled: Boolean(credential?.enrolledAt),
      recoveryCodesRemaining: codes,
      sessions: sessions.map(s => ({
        ...s,
        current: s.id === currentSessionId
      })),
      events
    };
  }
  private async requireStepUp(userId: string, sessionId: string) {
    const session = await this.db.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null }
    });
    if (
      !session?.stepUpVerifiedAt ||
      Date.now() - session.stepUpVerifiedAt.getTime() >
        this.config.MFA_STEP_UP_TTL_SECONDS * 1000
    )
      throw new DomainError(
        "STEP_UP_REQUIRED",
        "Recent password and authenticator verification is required",
        403
      );
  }
  private async stepUpLocked(
    userId: string,
    sessionId: string,
    password: string,
    code: string,
    ip: string
  ) {
    await this.throttle(userId, ip);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      include: { mfaCredential: true }
    });
    if (
      !user.passwordHash ||
      !(await verifyPassword(user.passwordHash, password)) ||
      !user.mfaCredential?.enrolledAt
    )
      throw new DomainError(
        "STEP_UP_INVALID",
        "Security verification failed",
        401
      );
    const step = this.verifyCode(
      this.decrypt(
        user.mfaCredential.encryptedSecret,
        user.mfaCredential.keyVersion
      ),
      code,
      user.mfaCredential.lastAcceptedStep
    );
    if (step === null)
      throw new DomainError(
        "STEP_UP_INVALID",
        "Security verification failed",
        401
      );
    await this.db.$transaction(async tx => {
      const won = await tx.mfaCredential.updateMany({
        where: {
          userId,
          lastAcceptedStep: user.mfaCredential!.lastAcceptedStep
        },
        data: { lastAcceptedStep: step }
      });
      if (won.count !== 1)
        throw new DomainError(
          "MFA_CODE_REPLAYED",
          "Authenticator code was already used",
          401
        );
      await tx.session.update({
        where: { id: sessionId },
        data: { stepUpVerifiedAt: new Date() }
      });
    });
    return { ok: true, validForSeconds: this.config.MFA_STEP_UP_TTL_SECONDS };
  }
  private async regenerateRecoveryCodesLocked(
    userId: string,
    sessionId: string,
    ip: string
  ) {
    await this.requireStepUp(userId, sessionId);
    const codes = this.recoveryCodes(),
      operationId = randomBytes(16).toString("hex");
    await this.db.$transaction(async tx => {
      await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.mfaRecoveryCode.createMany({
        data: codes.map(value => ({ userId, codeHash: digest(value) }))
      });
      await tx.session.update({
        where: { id: sessionId },
        data: { stepUpVerifiedAt: null }
      });
      await tx.securityAuditEvent.create({
        data: { userId, type: "MFA_RECOVERY_REGENERATED", ipDigest: digest(ip) }
      });
      await queueSecurityNotification(tx, {
        userId,
        type: "RECOVERY_CODES_REGENERATED",
        idempotencyKey: `recovery-regenerated:${userId}:${operationId}`
      });
    });
    return { recoveryCodes: codes };
  }
  private async startReplacementLocked(userId: string, sessionId: string) {
    await this.requireStepUp(userId, sessionId);
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, mfaCredential: true }
    });
    if (!user.mfaCredential?.enrolledAt)
      throw new DomainError(
        "MFA_ENROLLMENT_REQUIRED",
        "Authenticator enrollment is required",
        409
      );
    const secret = base32(randomBytes(20)),
      expiresAt = new Date(Date.now() + 600_000);
    await this.db.mfaCredential.update({
      where: { userId },
      data: {
        pendingEncryptedSecret: this.encrypt(secret),
        pendingKeyVersion: this.config.MFA_KEY_VERSION,
        pendingExpiresAt: expiresAt
      }
    });
    const uri = `otpauth://totp/${encodeURIComponent(`${this.config.PRODUCT_NAME}:${user.email ?? userId}`)}?secret=${secret}&issuer=${encodeURIComponent(this.config.PRODUCT_NAME)}&algorithm=SHA1&digits=6&period=30`;
    return {
      manualKey: secret,
      qrCodeDataUrl: await QRCode.toDataURL(uri, {
        errorCorrectionLevel: "M",
        margin: 1
      }),
      expiresAt
    };
  }
  private async confirmReplacementLocked(
    userId: string,
    sessionId: string,
    code: string,
    ip: string
  ) {
    await this.throttle(userId, ip);
    await this.requireStepUp(userId, sessionId);
    const row = await this.db.mfaCredential.findUniqueOrThrow({
      where: { userId }
    });
    if (
      !row.pendingEncryptedSecret ||
      !row.pendingKeyVersion ||
      !row.pendingExpiresAt ||
      row.pendingExpiresAt <= new Date()
    )
      throw new DomainError(
        "MFA_REPLACEMENT_EXPIRED",
        "Authenticator replacement expired",
        409
      );
    const step = this.verifyCode(
      this.decrypt(row.pendingEncryptedSecret, row.pendingKeyVersion),
      code,
      null
    );
    if (step === null)
      throw new DomainError(
        "MFA_CODE_INVALID",
        "Authenticator code is invalid or expired",
        401
      );
    const codes = this.recoveryCodes();
    await this.db.$transaction(async tx => {
      await tx.mfaCredential.update({
        where: { userId },
        data: {
          encryptedSecret: row.pendingEncryptedSecret!,
          keyVersion: row.pendingKeyVersion!,
          lastAcceptedStep: step,
          pendingEncryptedSecret: null,
          pendingKeyVersion: null,
          pendingExpiresAt: null
        }
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.mfaRecoveryCode.createMany({
        data: codes.map(value => ({ userId, codeHash: digest(value) }))
      });
      await tx.session.updateMany({
        where: { userId, id: { not: sessionId }, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await tx.securityAuditEvent.create({
        data: { userId, type: "MFA_REPLACED", ipDigest: digest(ip) }
      });
      await queueSecurityNotification(tx, {
        userId,
        type: "MFA_REPLACED",
        idempotencyKey: `mfa-replaced:${userId}:${row.pendingExpiresAt!.toISOString()}`
      });
    });
    const session = await this.db.session.findUniqueOrThrow({
      where: { id: sessionId }
    });
    return {
      ...(await this.rotate(
        userId,
        sessionId,
        session.assurance === "ADMIN_MFA_VERIFIED"
      )),
      recoveryCodes: codes
    };
  }
  private async revokeSessionLocked(
    userId: string,
    currentSessionId: string,
    target: string,
    allOthers = false
  ) {
    if (allOthers) await this.requireStepUp(userId, currentSessionId);
    if (target === currentSessionId)
      throw new DomainError(
        "USE_LOGOUT",
        "Use logout for the current session",
        409
      );
    return this.db.$transaction(async tx => {
      const result = await tx.session.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(allOthers ? { id: { not: currentSessionId } } : { id: target })
        },
        data: { revokedAt: new Date() }
      });
      if (!allOthers && result.count !== 1)
        throw new DomainError("SESSION_NOT_FOUND", "Session not found", 404);
      if (allOthers)
        await tx.session.update({
          where: { id: currentSessionId },
          data: { stepUpVerifiedAt: null }
        });
      await tx.securityAuditEvent.create({
        data: {
          userId,
          type: "SESSION_REVOKED",
          metadata: { scope: allOthers ? "others" : "single" }
        }
      });
      if (allOthers || result.count > 1)
        await queueSecurityNotification(tx, {
          userId,
          type: "SESSIONS_REVOKED",
          idempotencyKey: `sessions-revoked:${userId}:${randomBytes(16).toString("hex")}`
        });
      return { revoked: result.count };
    });
  }
}
