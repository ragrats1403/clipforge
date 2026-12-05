import type { PrismaClient } from "@clip/database";
import { queueSecurityNotification } from "./security-notifications.js";
import { randomUUID } from "node:crypto";

// Trusted operator entry point only; deliberately has no HTTP route.
export async function revokeAdministrator(
  db: PrismaClient,
  email: string,
  confirmation: string
) {
  const normalized = email.trim().toLowerCase();
  if (confirmation !== `REVOKE-ADMIN:${normalized}`)
    throw new Error("Exact administrator revocation confirmation is required");
  return db.$transaction(async tx => {
    const target = await tx.user.findUnique({
      where: { normalizedEmail: normalized }
    });
    if (!target)
      throw new Error("Exact canonical system administrator was not found");
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${target.id} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: target.id } });
    if (!user.isSystemAdmin)
      throw new Error("Exact canonical system administrator was not found");
    await tx.user.update({
      where: { id: user.id },
      data: { isSystemAdmin: false }
    });
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    await tx.securityAuditEvent.create({
      data: {
        userId: user.id,
        type: "SESSION_REVOKED",
        metadata: {
          reason: "administrator privilege revoked",
          administratorPrivilegeChanged: true
        }
      }
    });
    await queueSecurityNotification(tx, {
      userId: user.id,
      type: "ADMIN_PRIVILEGE_CHANGED",
      idempotencyKey: `admin-privilege-revoked:${user.id}:${randomUUID()}`
    });
    return { status: "administrator-privilege-revoked", userId: user.id };
  });
}

export async function recoverAdministratorMfa(
  db: PrismaClient,
  email: string,
  confirmation: string
) {
  const normalized = email.trim().toLowerCase();
  if (confirmation !== `RESET-MFA:${normalized}`)
    throw new Error("Exact administrator recovery confirmation is required");
  return db.$transaction(async tx => {
    const target = await tx.user.findUnique({
      where: { normalizedEmail: normalized }
    });
    if (!target)
      throw new Error("Exact canonical system administrator was not found");
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${target.id} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: target.id } });
    if (!user?.isSystemAdmin)
      throw new Error("Exact canonical system administrator was not found");
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
    await tx.mfaCredential.deleteMany({ where: { userId: user.id } });
    await tx.securityAuditEvent.create({
      data: {
        userId: user.id,
        type: "MFA_REPLACED",
        metadata: { trustedOperatorRecovery: true, forcedReEnrollment: true }
      }
    });
    await queueSecurityNotification(tx, {
      userId: user.id,
      type: "ADMIN_MFA_RECOVERY",
      idempotencyKey: `admin-mfa-recovery:${user.id}:${randomUUID()}`
    });
    return {
      status: "administrator-mfa-reenrollment-required",
      userId: user.id
    };
  });
}
