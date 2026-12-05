import { Inject, Injectable } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import { CREDIT_ACCOUNTING_VERSION, DomainError } from "@clip/shared";
import type { Prisma, PrismaClient } from "@clip/database";

type Tx = Prisma.TransactionClient;
@Injectable()
export class CreditService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig
  ) {}
  private async lock(tx: Tx, workspaceId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 17))`;
  }
  private async activeGrant(
    workspaceId: string,
    tx: Tx | PrismaClient = this.db
  ) {
    const now = new Date();
    return (
      (await tx.creditGrant.findFirst({
        where: {
          workspaceId,
          kind: "PAID_PERIOD",
          periodStart: { lte: now },
          periodEnd: { gt: now }
        },
        orderBy: { createdAt: "desc" }
      })) ??
      tx.creditGrant.findFirst({
        where: { workspaceId, kind: "TRIAL_LIFETIME" },
        orderBy: { createdAt: "desc" }
      })
    );
  }
  async balance(workspaceId: string, tx: Tx | PrismaClient = this.db) {
    const now = new Date(),
      grant = await this.activeGrant(workspaceId, tx);
    if (!grant)
      return {
        grantId: null,
        granted: 0n,
        consumed: 0n,
        reserved: 0n,
        available: 0n
      };
    const [spent, reserved] = await Promise.all([
      tx.creditLedgerEntry.aggregate({
        where: { workspaceId, grantId: grant.id },
        _sum: { units: true }
      }),
      tx.creditReservation.aggregate({
        where: {
          workspaceId,
          grantId: grant.id,
          status: "ACTIVE",
          expiresAt: { gt: now }
        },
        _sum: { units: true }
      })
    ]);
    const granted = grant.units,
      consumed = -(spent._sum.units ?? 0n),
      activeReserved = reserved._sum.units ?? 0n;
    return {
      grantId: grant.id,
      granted,
      consumed,
      reserved: activeReserved,
      available:
        granted > consumed + activeReserved
          ? granted - consumed - activeReserved
          : 0n
    };
  }
  async reserve(
    tx: Tx,
    workspaceId: string,
    sourceType: string,
    sourceId: string,
    units: bigint,
    idempotencyKey: string
  ) {
    if (!this.config.BILLING_ENABLED) return null;
    await this.lock(tx, workspaceId);
    const policy = await tx.workspaceQuotaPolicy.findUnique({
      where: { workspaceId }
    });
    if (policy?.policyVersion === "internal-owner-quota-v1") return null;
    const existing = await tx.creditReservation.findUnique({
      where: { idempotencyKey }
    });
    if (existing) return existing;
    const balance = await this.balance(workspaceId, tx);
    if (!balance.grantId)
      throw new DomainError(
        "TRIAL_ACTIVATION_REQUIRED",
        "Verify a payment method or subscribe before processing media",
        402,
        { requiredUnits: units.toString(), availableUnits: "0" }
      );
    if (balance.available < units)
      throw new DomainError(
        "INSUFFICIENT_CREDITS",
        "This video requires more AI credits than are available",
        402,
        {
          requiredUnits: units.toString(),
          availableUnits: balance.available.toString()
        }
      );
    return tx.creditReservation.create({
      data: {
        workspaceId,
        grantId: balance.grantId,
        units,
        sourceType,
        sourceId,
        idempotencyKey,
        expiresAt: new Date(
          Date.now() + this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS * 1000
        )
      }
    });
  }
  async settle(sourceType: string, sourceId: string) {
    if (!this.config.BILLING_ENABLED) return;
    await this.db.$transaction(async tx => {
      const rows = await tx.creditReservation.findMany({
        where: { sourceType, sourceId, status: "ACTIVE" }
      });
      for (const row of rows) {
        await this.lock(tx, row.workspaceId);
        await tx.creditLedgerEntry.createMany({
          data: [
            {
              workspaceId: row.workspaceId,
              grantId: row.grantId,
              units: -row.units,
              entryType: "CONSUMPTION",
              sourceType,
              sourceId,
              idempotencyKey: `credit:${sourceType}:${sourceId}`,
              accountingVersion: CREDIT_ACCOUNTING_VERSION
            }
          ],
          skipDuplicates: true
        });
        await tx.creditReservation.update({
          where: { id: row.id },
          data: { status: "SETTLED", settledAt: new Date() }
        });
      }
    });
  }
  async release(sourceType: string, sourceId: string) {
    if (this.config.BILLING_ENABLED)
      await this.db.creditReservation.updateMany({
        where: { sourceType, sourceId, status: "ACTIVE" },
        data: { status: "RELEASED", releasedAt: new Date() }
      });
  }
}
