import { createHash } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { Prisma, PrismaClient, PublicPlanCode } from "@clip/database";
import {
  checkoutPlanSchema,
  DomainError,
  PLAN_CATALOG,
  publicPlanJson,
  publicPlanCodes,
  type PublicPlanCode as SharedPlanCode
} from "@clip/shared";
import type Stripe from "stripe";
import type { Principal } from "./security.js";
import { CreditService } from "./credit.service.js";
import type {
  BillingProvider,
  ProviderSubscription
} from "./billing-provider.js";

type Tx = Prisma.TransactionClient;
@Injectable()
export class BillingService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject("BILLING_PROVIDER")
    private readonly provider: BillingProvider | null,
    @Inject(CreditService) private readonly credits: CreditService
  ) {}
  catalog() {
    return publicPlanCodes.map(code => publicPlanJson(PLAN_CATALOG[code]));
  }
  private async owner(p: Principal) {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId }
      },
      include: { user: true, workspace: { include: { quotaPolicy: true } } }
    });
    if (!row || row.role !== "OWNER")
      throw new NotFoundException("Resource not found");
    return row;
  }
  private enabled() {
    if (!this.config.BILLING_ENABLED || !this.provider)
      throw new DomainError(
        "BILLING_NOT_CONFIGURED",
        "Billing is not configured",
        503
      );
  }
  private price(plan: Exclude<SharedPlanCode, "TRIAL">) {
    const value =
      plan === "STARTER"
        ? this.config.STRIPE_STARTER_PRICE_ID
        : plan === "CREATOR"
          ? this.config.STRIPE_CREATOR_PRICE_ID
          : this.config.STRIPE_PRO_PRICE_ID;
    if (!value)
      throw new DomainError(
        "BILLING_NOT_CONFIGURED",
        "Plan price is not configured",
        503
      );
    return value;
  }
  private planForPrice(priceId: string): SharedPlanCode | null {
    return priceId === this.config.STRIPE_STARTER_PRICE_ID
      ? "STARTER"
      : priceId === this.config.STRIPE_CREATOR_PRICE_ID
        ? "CREATOR"
        : priceId === this.config.STRIPE_PRO_PRICE_ID
          ? "PRO"
          : null;
  }
  private async ensurePublic(
    row: Awaited<ReturnType<BillingService["owner"]>>
  ) {
    if (row.workspace.quotaPolicy?.policyVersion === "internal-owner-quota-v1")
      throw new DomainError(
        "INTERNAL_WORKSPACE_NOT_BILLABLE",
        "Internal owner workspaces do not use subscriptions",
        409
      );
  }
  private entitlement(workspaceId: string, tx: Tx | PrismaClient = this.db) {
    return tx.workspaceProductEntitlement.upsert({
      where: {
        workspaceId_productCode: { workspaceId, productCode: "CLIPPING" }
      },
      update: {},
      create: { workspaceId, productCode: "CLIPPING" }
    });
  }
  async summary(p: Principal) {
    await this.owner(p);
    const entitlement = await this.db.workspaceProductEntitlement.findUnique({
      where: {
        workspaceId_productCode: {
          workspaceId: p.workspaceId,
          productCode: "CLIPPING"
        }
      }
    });
    const balance = await this.credits.balance(p.workspaceId);
    return {
      productCode: "CLIPPING",
      account: entitlement ?? {
        currentPlan: "TRIAL",
        pendingPlan: null,
        status: "NONE",
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false
      },
      credits: {
        grantedUnits: balance.granted.toString(),
        consumedUnits: balance.consumed.toString(),
        reservedUnits: balance.reserved.toString(),
        availableUnits: balance.available.toString()
      }
    };
  }
  async checkout(p: Principal, raw: unknown) {
    this.enabled();
    const row = await this.owner(p);
    await this.ensurePublic(row);
    const { planCode } = checkoutPlanSchema.parse(raw);
    const account = await this.db.workspaceBillingAccount.upsert({
      where: { workspaceId: p.workspaceId },
      update: {},
      create: { workspaceId: p.workspaceId }
    });
    const entitlement = await this.entitlement(p.workspaceId);
    if (entitlement.stripeSubscriptionId && entitlement.status !== "CANCELED")
      throw new DomainError(
        "BILLING_PORTAL_REQUIRED",
        "Manage an existing subscription in the billing portal",
        409
      );
    return this.provider!.createCheckout({
      workspaceId: p.workspaceId,
      userEmail: row.user.email!,
      planCode,
      priceId: this.price(planCode),
      customerId: account.stripeCustomerId,
      successUrl: `${this.config.APP_PUBLIC_URL}/usage?checkout=success`,
      cancelUrl: `${this.config.APP_PUBLIC_URL}/pricing?checkout=cancelled`
    });
  }
  async trial(p: Principal) {
    this.enabled();
    const row = await this.owner(p);
    await this.ensurePublic(row);
    if (!row.user.emailVerifiedAt)
      throw new DomainError(
        "EMAIL_VERIFICATION_REQUIRED",
        "Verify your email before activating a trial",
        403
      );
    if (
      await this.db.trialPaymentIdentity.findUnique({
        where: { workspaceId: p.workspaceId }
      })
    )
      throw new DomainError(
        "TRIAL_ALREADY_GRANTED",
        "This workspace has already received its trial",
        409
      );
    const account = await this.db.workspaceBillingAccount.upsert({
      where: { workspaceId: p.workspaceId },
      update: {},
      create: { workspaceId: p.workspaceId }
    });
    return this.provider!.createTrialSetup({
      workspaceId: p.workspaceId,
      userEmail: row.user.email!,
      customerId: account.stripeCustomerId,
      successUrl: `${this.config.APP_PUBLIC_URL}/usage?trial=verified`,
      cancelUrl: `${this.config.APP_PUBLIC_URL}/pricing?trial=cancelled`
    });
  }
  async portal(p: Principal) {
    this.enabled();
    const row = await this.owner(p);
    await this.ensurePublic(row);
    const account = await this.db.workspaceBillingAccount.findUnique({
      where: { workspaceId: p.workspaceId }
    });
    if (!account?.stripeCustomerId)
      throw new DomainError(
        "BILLING_CUSTOMER_REQUIRED",
        "No billing profile exists",
        409
      );
    return this.provider!.createPortal(
      account.stripeCustomerId,
      `${this.config.APP_PUBLIC_URL}/usage`
    );
  }
  private quota(plan: SharedPlanCode) {
    const value = PLAN_CATALOG[plan];
    return {
      policyVersion: `plan-${plan.toLowerCase()}-v1`,
      videoSecondsPerPeriod: null,
      workflowRunsPerPeriod: null,
      finalClipsPerPeriod: null,
      finalOutputSecondsPerPeriod: null,
      editRenderSecondsPerPeriod: null,
      storageBytes: value.storageBytes,
      maxConcurrentWorkflows: value.workflowConcurrency,
      maxSourceUploadBytes: value.maxUploadBytes
    };
  }
  private async applyPlan(tx: Tx, workspaceId: string, plan: SharedPlanCode) {
    const existing = await tx.workspaceQuotaPolicy.findUnique({
      where: { workspaceId }
    });
    if (existing?.policyVersion === "internal-owner-quota-v1") return false;
    await tx.workspaceQuotaPolicy.upsert({
      where: { workspaceId },
      update: this.quota(plan),
      create: { workspaceId, ...this.quota(plan) }
    });
    return true;
  }
  private status(value: string) {
    return value === "active" || value === "trialing"
      ? "ACTIVE"
      : value === "past_due" || value === "unpaid"
        ? "PAST_DUE"
        : value === "canceled"
          ? "CANCELED"
          : "INCOMPLETE";
  }
  private async reconcileSubscription(
    subscription: ProviderSubscription,
    eventCreatedAt: Date,
    grantPeriodCredits: boolean
  ) {
    const plan = this.planForPrice(subscription.priceId);
    if (!plan)
      throw new DomainError(
        "BILLING_PRICE_UNKNOWN",
        "Stripe subscription references an unknown price",
        409
      );
    await this.db.$transaction(async tx => {
      let entitlement = await tx.workspaceProductEntitlement.findUnique({
        where: { stripeSubscriptionId: subscription.id }
      });
      let account = entitlement
        ? await tx.workspaceBillingAccount.findUnique({
            where: { workspaceId: entitlement.workspaceId }
          })
        : await tx.workspaceBillingAccount.findFirst({
            where: { stripeCustomerId: subscription.customerId }
          });
      if (!account && subscription.workspaceId)
        account = await tx.workspaceBillingAccount.upsert({
          where: { workspaceId: subscription.workspaceId },
          update: { stripeCustomerId: subscription.customerId },
          create: {
            workspaceId: subscription.workspaceId,
            stripeCustomerId: subscription.customerId
          }
        });
      if (!account)
        throw new DomainError(
          "BILLING_WORKSPACE_UNKNOWN",
          "Subscription workspace is unknown",
          404
        );
      entitlement ??= await this.entitlement(account.workspaceId, tx);
      const mapped = this.status(subscription.status),
        entitled =
          mapped === "ACTIVE" ||
          (mapped === "PAST_DUE" && subscription.periodEnd > new Date()),
        stale = Boolean(
          entitlement.latestStripeEventCreatedAt &&
          entitlement.latestStripeEventCreatedAt > eventCreatedAt
        );
      const internal =
        (
          await tx.workspaceQuotaPolicy.findUnique({
            where: { workspaceId: account.workspaceId }
          })
        )?.policyVersion === "internal-owner-quota-v1";
      if (internal) return;
      if (entitled && grantPeriodCredits) {
        const units = PLAN_CATALOG[plan].monthlyCreditUnits!;
        await tx.creditGrant.createMany({
          data: [
            {
              workspaceId: account.workspaceId,
              kind: "PAID_PERIOD",
              units,
              periodStart: subscription.periodStart,
              periodEnd: subscription.periodEnd,
              sourceId: subscription.id,
              idempotencyKey: `paid:${subscription.id}:${subscription.periodStart.toISOString()}`
            }
          ],
          skipDuplicates: true
        });
      }
      if (stale) return;
      const effectivePlan = entitled ? plan : "TRIAL";
      await this.applyPlan(tx, account.workspaceId, effectivePlan);
      await tx.workspaceBillingAccount.update({
        where: { id: account.id },
        data: { stripeCustomerId: subscription.customerId }
      });
      await tx.workspaceProductEntitlement.update({
        where: { id: entitlement.id },
        data: {
          currentPlan: effectivePlan as PublicPlanCode,
          pendingPlan: subscription.cancelAtPeriodEnd ? "TRIAL" : null,
          pendingPlanEffectiveAt: subscription.cancelAtPeriodEnd
            ? subscription.periodEnd
            : null,
          status: mapped,
          stripeSubscriptionId: subscription.id,
          stripePriceId: subscription.priceId,
          currentPeriodStart: subscription.periodStart,
          currentPeriodEnd: subscription.periodEnd,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          latestStripeEventCreatedAt: eventCreatedAt
        }
      });
    });
  }
  async webhook(rawBody: Buffer, signature: string | undefined) {
    this.enabled();
    if (!signature)
      throw new DomainError(
        "BILLING_SIGNATURE_INVALID",
        "Stripe signature is required",
        400
      );
    let event: Stripe.Event;
    try {
      event = this.provider!.constructEvent(
        rawBody,
        signature,
        this.config.STRIPE_WEBHOOK_SECRET!
      );
    } catch {
      throw new DomainError(
        "BILLING_SIGNATURE_INVALID",
        "Stripe signature is invalid",
        400
      );
    }
    if (event.livemode)
      throw new DomainError(
        "BILLING_LIVE_EVENT_REJECTED",
        "Live Stripe events are not accepted",
        400
      );
    if (
      await this.db.billingWebhookEvent.findUnique({
        where: { stripeEventId: event.id }
      })
    )
      return { received: true, duplicate: true };
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session,
        workspaceId =
          session.metadata?.workspaceId ?? session.client_reference_id;
      if (
        workspaceId &&
        session.mode === "setup" &&
        typeof session.setup_intent === "string"
      ) {
        const verified = await this.provider!.retrieveSetupFingerprint(
            session.setup_intent
          ),
          hash = createHash("sha256")
            .update(verified.fingerprint)
            .digest("hex");
        await this.db.$transaction(async tx => {
          const existing = await tx.trialPaymentIdentity.findUnique({
            where: { workspaceId }
          });
          if (existing) {
            if (existing.paymentMethodFingerprintHash === hash) return;
            throw new DomainError(
              "TRIAL_ALREADY_GRANTED",
              "This workspace has already received its trial",
              409
            );
          }
          const account = await tx.workspaceBillingAccount.upsert({
            where: { workspaceId },
            update: { stripeCustomerId: verified.customerId },
            create: { workspaceId, stripeCustomerId: verified.customerId }
          });
          const internal = await tx.workspaceQuotaPolicy.findUnique({
            where: { workspaceId }
          });
          if (internal?.policyVersion === "internal-owner-quota-v1") return;
          try {
            await tx.trialPaymentIdentity.create({
              data: {
                workspaceId,
                stripeCustomerId: verified.customerId,
                paymentMethodFingerprintHash: hash,
                grantedAt: new Date()
              }
            });
          } catch (error) {
            if ((error as { code?: string }).code === "P2002")
              throw new DomainError(
                "TRIAL_PAYMENT_METHOD_INELIGIBLE",
                "This payment method has already received a trial",
                409
              );
            throw error;
          }
          await this.applyPlan(tx, workspaceId, "TRIAL");
          await tx.creditGrant.create({
            data: {
              workspaceId,
              kind: "TRIAL_LIFETIME",
              units: PLAN_CATALOG.TRIAL.lifetimeCreditUnits!,
              sourceId: account.id,
              idempotencyKey: `trial:${hash}`
            }
          });
        });
      }
    }
    if (
      [
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
        "invoice.paid",
        "invoice.payment_failed"
      ].includes(event.type)
    ) {
      const object = event.data.object as unknown as {
        id: string;
        subscription?: string | { id: string };
        parent?: {
          subscription_details?: { subscription?: string | { id: string } };
        };
      };
      const reference =
        object.subscription ??
        object.parent?.subscription_details?.subscription;
      const id = event.type.startsWith("customer.subscription")
        ? object.id
        : typeof reference === "string"
          ? reference
          : reference?.id;
      if (id)
        await this.reconcileSubscription(
          await this.provider!.retrieveSubscription(id),
          new Date(event.created * 1000),
          event.type === "invoice.paid"
        );
    }
    try {
      await this.db.billingWebhookEvent.create({
        data: {
          stripeEventId: event.id,
          eventType: event.type,
          stripeCreatedAt: new Date(event.created * 1000)
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return { received: true, duplicate: true };
    }
    return { received: true, duplicate: false };
  }
}
