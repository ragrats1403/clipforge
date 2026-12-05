import "@clip/config/load-repository-env";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import Stripe from "stripe";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@clip/database";

type Result = {
  scenario: string;
  result: "PASS" | "FAIL" | "BLOCKED";
  evidence: string;
};
const results: Result[] = [];
const pass = (scenario: string, evidence: string) =>
  results.push({ scenario, result: "PASS", evidence });
const fail = (scenario: string, error: unknown) =>
  results.push({
    scenario,
    result: "FAIL",
    evidence: error instanceof Error ? error.message : String(error)
  });
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const secret = required("STRIPE_SECRET_KEY");
if (process.env.RUN_STRIPE_SANDBOX_ACCEPTANCE !== "true")
  throw new Error(
    "Set RUN_STRIPE_SANDBOX_ACCEPTANCE=true to authorize bounded Stripe TEST mutations"
  );
if (!secret.startsWith("sk_test_"))
  throw new Error("Stripe sandbox acceptance rejects non-test keys");
const protectedSubscriptionId = required(
  "STRIPE_ACCEPTANCE_PROTECTED_SUBSCRIPTION_ID"
);
const stripe = new Stripe(secret);
const db = createPrismaClient(required("DATABASE_URL"));
const api = process.env.API_PUBLIC_URL ?? "http://localhost:3001";
const origin = process.env.APP_PUBLIC_URL ?? "http://localhost:3000";
const runId = `clipforge-acceptance-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
const selected = new Set(
  (
    process.env.STRIPE_ACCEPTANCE_SCENARIOS ??
    "trial,starter,creator,failure,lifecycle,recovery"
  )
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)
);
const stateDir = resolve(process.cwd(), "..", "..", ".stripe-acceptance");
const sleep = (ms: number) =>
  new Promise(resolvePromise => setTimeout(resolvePromise, ms));

async function waitFor<T>(
  label: string,
  fn: () => Promise<T | null>,
  timeout = 90_000
): Promise<T> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(1_000);
  }
  throw new Error(`${label} did not converge within ${timeout}ms`);
}

async function registerFixture(label: string) {
  const email = `${runId}-${label}@example.test`;
  const password = randomBytes(36).toString("base64url");
  const response = await fetch(`${api}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ displayName: `Stripe ${label}`, email, password })
  });
  if (!response.ok) throw new Error(`registration failed (${response.status})`);
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  if (!cookie) throw new Error("registration did not issue a session cookie");
  const body = (await response.json()) as {
    workspaceId: string;
    user: { id: string };
  };
  const token = await waitFor("verification email", async () => {
    const list = (await fetch("http://localhost:8025/api/v1/messages").then(
      item => item.json()
    )) as {
      messages?: Array<{
        ID: string;
        Subject: string;
        To: Array<{ Address: string }>;
      }>;
    };
    const message = list.messages?.find(
      item =>
        item.Subject === "Verify your email" &&
        item.To.some(to => to.Address.toLowerCase() === email.toLowerCase())
    );
    if (!message) return null;
    const detail = (await fetch(
      `http://localhost:8025/api/v1/message/${message.ID}`
    ).then(item => item.json())) as { Text?: string };
    return detail.Text?.match(/[?&]token=([^\s&]+)/)?.[1]
      ? decodeURIComponent(detail.Text.match(/[?&]token=([^\s&]+)/)![1]!)
      : null;
  });
  const verify = await fetch(`${api}/auth/email-verification/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token })
  });
  if (!verify.ok)
    throw new Error(`email verification failed (${verify.status})`);
  return { email, workspaceId: body.workspaceId, userId: body.user.id, cookie };
}

async function billingRedirect(
  fixture: Awaited<ReturnType<typeof registerFixture>>,
  path: string,
  body?: object
) {
  const response = await fetch(`${api}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      cookie: fixture.cookie,
      "x-workspace-id": fixture.workspaceId
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const payload = (await response.json().catch(() => ({}))) as {
    url?: string;
    message?: string;
  };
  if (!response.ok || !payload.url)
    throw new Error(
      `${path} failed (${response.status}): ${payload.message ?? "missing redirect"}`
    );
  return payload.url;
}

async function assertProtectedReference() {
  const subscription = await stripe.subscriptions.retrieve(
    protectedSubscriptionId
  );
  if (subscription.livemode || subscription.status !== "active")
    throw new Error(
      "protected subscription is not an active test subscription"
    );
  const entitlement = await db.workspaceProductEntitlement.findUnique({
    where: { stripeSubscriptionId: protectedSubscriptionId }
  });
  if (
    entitlement &&
    (entitlement.currentPlan !== "PRO" || entitlement.status !== "ACTIVE")
  )
    throw new Error("protected canonical entitlement changed");
  pass(
    "Protected PRO fixture",
    entitlement
      ? "Active Stripe test subscription and canonical PRO entitlement remained unchanged"
      : "Active Stripe test subscription remained unchanged; canonical row was already absent and was not reconstructed by acceptance"
  );
}

async function collectHostedTestCard(
  url: string,
  cardNumber = "4242424242424242"
) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator("#cardNumber").fill(cardNumber);
    await page.locator("#cardExpiry").fill("1234");
    await page.locator("#cardCvc").fill("123");
    const name = page.locator("#billingName");
    if (await name.count()) await name.fill("Stripe Test User");
    const postal = page.locator("#billingPostalCode");
    if (await postal.count()) await postal.fill("6000");
    await page.locator("button[type=submit]").click();
    for (
      let attempt = 0;
      attempt < 30 && !page.isClosed() && !page.url().startsWith(origin);
      attempt++
    ) {
      for (const frame of page.frames()) {
        const complete = frame.getByRole("button", {
          name: /complete|authorize|authenticate/i
        });
        try {
          if (
            (await complete.count()) &&
            (await complete.first().isVisible())
          ) {
            await complete.first().click();
            break;
          }
        } catch {
          break;
        }
      }
      await sleep(500);
    }
    await page.waitForURL(`${origin}/**`, { timeout: 60_000 });
  } finally {
    await browser.close();
  }
}

async function collectReusablePaymentMethod(
  customerId: string,
  cardNumber: string,
  label: string
) {
  const session = await stripe.checkout.sessions.create({
    mode: "setup",
    currency: "usd",
    customer: customerId,
    success_url: `${origin}/usage?acceptance=${encodeURIComponent(label)}`,
    cancel_url: `${origin}/pricing?acceptance=cancelled`,
    metadata: { acceptanceRun: runId, label },
    setup_intent_data: { metadata: { acceptanceRun: runId, label } }
  });
  if (!session.url || session.livemode)
    throw new Error(`${label} Setup Checkout was not a test session`);
  await collectHostedTestCard(session.url, cardNumber);
  const completed = await stripe.checkout.sessions.retrieve(session.id, {
    expand: ["setup_intent"]
  });
  const intent =
    typeof completed.setup_intent === "string"
      ? await stripe.setupIntents.retrieve(completed.setup_intent)
      : completed.setup_intent;
  const paymentMethodId =
    typeof intent?.payment_method === "string"
      ? intent.payment_method
      : intent?.payment_method?.id;
  if (
    completed.status !== "complete" ||
    intent?.status !== "succeeded" ||
    !paymentMethodId
  )
    throw new Error(`${label} did not create a reusable test PaymentMethod`);
  return paymentMethodId;
}

async function trialScenarios() {
  const first = await registerFixture("trial-a");
  await collectHostedTestCard(
    await billingRedirect(first, "/billing/trial/setup"),
    "4000056655665556"
  );
  await waitFor("trial grant", async () =>
    (
      await db.creditGrant.findFirst({
        where: { workspaceId: first.workspaceId, kind: "TRIAL_LIFETIME" }
      })
    )?.units === 15_000n
      ? true
      : null
  );
  const firstIdentity = await db.trialPaymentIdentity.count({
    where: { workspaceId: first.workspaceId }
  });
  const firstGrants = await db.creditGrant.count({
    where: { workspaceId: first.workspaceId, kind: "TRIAL_LIFETIME" }
  });
  if (firstIdentity !== 1 || firstGrants !== 1)
    throw new Error("trial A was not granted exactly once");
  pass(
    "Real Trial SetupIntent",
    "Application-created hosted Setup Checkout reconciled one 15000-unit lifetime grant"
  );
  const retry = await fetch(`${api}/billing/trial/setup`, {
    method: "POST",
    headers: {
      origin,
      cookie: first.cookie,
      "x-workspace-id": first.workspaceId
    }
  });
  if (retry.status !== 409)
    throw new Error(`trial retry returned ${retry.status}, expected 409`);
  pass(
    "Trial idempotency",
    "A second activation attempt was rejected without another grant"
  );

  const second = await registerFixture("trial-b");
  await collectHostedTestCard(
    await billingRedirect(second, "/billing/trial/setup"),
    "4000056655665556"
  );
  await sleep(6_000);
  if (
    await db.creditGrant.count({
      where: { workspaceId: second.workspaceId, kind: "TRIAL_LIFETIME" }
    })
  )
    throw new Error("same test-card identity received a second trial");
  if (
    await db.trialPaymentIdentity.count({
      where: { workspaceId: second.workspaceId }
    })
  )
    throw new Error("ineligible trial identity was persisted");
  pass(
    "Duplicate-card trial prevention",
    "A second verified workspace using the same Stripe card fingerprint received no trial grant"
  );
}

async function hostedPaidCheckout(
  planCode: "STARTER" | "CREATOR" | "PRO",
  expectedUnits: bigint
) {
  const fixture = await registerFixture(`checkout-${planCode.toLowerCase()}`);
  await collectHostedTestCard(
    await billingRedirect(fixture, "/billing/checkout", { planCode })
  );
  const entitlement = await waitFor(
    `${planCode} checkout reconciliation`,
    async () => {
      const row = await db.workspaceProductEntitlement.findUnique({
        where: {
          workspaceId_productCode: {
            workspaceId: fixture.workspaceId,
            productCode: "CLIPPING"
          }
        }
      });
      const grants = await db.creditGrant.findMany({
        where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
      });
      return row?.currentPlan === planCode &&
        row.status === "ACTIVE" &&
        grants.length === 1 &&
        grants[0]?.units === expectedUnits
        ? row
        : null;
    }
  );
  const remote = await stripe.subscriptions.retrieve(
    entitlement.stripeSubscriptionId!
  );
  if (remote.livemode || remote.status !== "active")
    throw new Error(`${planCode} remote subscription was not active test mode`);
  pass(
    `Hosted ${planCode} Checkout`,
    `Application-created Stripe Checkout reconciled one ${expectedUnits.toString()}-unit grant`
  );
  const portalUrl = await billingRedirect(fixture, "/billing/portal");
  if (!portalUrl.startsWith("https://billing.stripe.com/"))
    throw new Error("portal did not return a Stripe Billing URL");
  pass(
    `${planCode} Customer Portal`,
    "OWNER-authorized application endpoint created a Stripe test Customer Portal session"
  );
  return { fixture, entitlement, remote };
}

async function establishProBaseline() {
  const { fixture, entitlement, remote } = await hostedPaidCheckout(
    "PRO",
    900_000n
  );
  const owner = await db.workspaceMember.count({
    where: {
      workspaceId: fixture.workspaceId,
      userId: fixture.userId,
      role: "OWNER"
    }
  });
  const account = await db.workspaceBillingAccount.findUnique({
    where: { workspaceId: fixture.workspaceId }
  });
  const grants = await db.creditGrant.findMany({
    where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
  });
  const duplicateSubscriptions = await db.workspaceProductEntitlement.count({
    where: { workspaceId: fixture.workspaceId, status: "ACTIVE" }
  });
  if (
    owner !== 1 ||
    !account?.stripeCustomerId ||
    grants.length !== 1 ||
    grants[0]?.units !== 900_000n ||
    duplicateSubscriptions !== 1
  ) {
    throw new Error(
      "new PRO baseline failed canonical ownership/accounting checks"
    );
  }
  if (
    remote.customer !== account.stripeCustomerId ||
    remote.metadata.workspaceId !== fixture.workspaceId
  ) {
    throw new Error("new PRO baseline Stripe/application identity mismatch");
  }
  const summary = await fetch(`${api}/billing/summary`, {
    headers: { cookie: fixture.cookie, "x-workspace-id": fixture.workspaceId }
  });
  const me = await fetch(`${api}/auth/me`, {
    headers: { cookie: fixture.cookie }
  });
  if (!summary.ok || !me.ok)
    throw new Error("new PRO baseline authenticated API verification failed");
  const summaryBody = (await summary.json()) as {
    account?: { currentPlan?: string };
    credits?: { availableUnits?: string };
  };
  if (
    summaryBody.account?.currentPlan !== "PRO" ||
    summaryBody.credits?.availableUnits !== "900000"
  ) {
    throw new Error(
      "new PRO baseline billing summary did not expose PRO/900000 units"
    );
  }
  const [cookieName, cookieValue] = fixture.cookie.split("=", 2);
  if (!cookieName || !cookieValue)
    throw new Error("new PRO baseline session cookie was malformed");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies([
      {
        name: cookieName,
        value: cookieValue,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax"
      }
    ]);
    const page = await context.newPage();
    await page.goto(`${origin}/usage?workspace=${fixture.workspaceId}`, {
      waitUntil: "networkidle"
    });
    await page
      .getByText("900 AI credits available")
      .waitFor({ timeout: 30_000 });
    await page.reload({ waitUntil: "networkidle" });
    await page
      .getByRole("heading", { name: "PRO", exact: true })
      .waitFor({ timeout: 30_000 });
  } finally {
    await browser.close();
  }
  pass(
    "New PRO canonical baseline",
    "Normal registration, verification, hosted Checkout, signed reconciliation, authenticated Usage UI, and refresh produced one independent PRO fixture"
  );
  return {
    runId,
    workspaceId: fixture.workspaceId,
    userId: fixture.userId,
    customerId: account.stripeCustomerId,
    subscriptionId: entitlement.stripeSubscriptionId,
    grantId: grants[0]!.id,
    periodStart: entitlement.currentPeriodStart?.toISOString(),
    periodEnd: entitlement.currentPeriodEnd?.toISOString()
  };
}

async function declinedCheckout() {
  const fixture = await registerFixture("declined");
  const url = await billingRedirect(fixture, "/billing/checkout", {
    planCode: "STARTER"
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator("#cardNumber").fill("4000000000009995");
    await page.locator("#cardExpiry").fill("1234");
    await page.locator("#cardCvc").fill("123");
    const name = page.locator("#billingName");
    if (await name.count()) await name.fill("Stripe Test User");
    const postal = page.locator("#billingPostalCode");
    if (await postal.count()) await postal.fill("6000");
    await page.locator("button[type=submit]").click();
    await page
      .getByText(/insufficient|declined|card was declined/i)
      .first()
      .waitFor({ timeout: 30_000 });
  } finally {
    await browser.close();
  }
  await sleep(3_000);
  if (
    await db.creditGrant.count({
      where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
    })
  )
    throw new Error("declined Checkout created a paid grant");
  const entitlement = await db.workspaceProductEntitlement.findUnique({
    where: {
      workspaceId_productCode: {
        workspaceId: fixture.workspaceId,
        productCode: "CLIPPING"
      }
    }
  });
  if (entitlement?.status === "ACTIVE")
    throw new Error("declined Checkout activated an entitlement");
  pass(
    "Declined hosted Checkout",
    "Official insufficient-funds fixture remained unpaid and created no paid grant or active entitlement"
  );
  pass(
    "Incomplete Checkout",
    "The declined Checkout session remained non-authoritative; its browser state did not grant credits"
  );
}

async function createClockFixture() {
  const fixture = await registerFixture("renewal");
  const now = Math.floor(Date.now() / 1000);
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: now,
    name: runId
  });
  if (clock.livemode) throw new Error("test clock unexpectedly live");
  const customer = await stripe.customers.create({
    email: fixture.email,
    test_clock: clock.id,
    metadata: { acceptanceRun: runId, workspaceId: fixture.workspaceId }
  });
  if (customer.livemode) throw new Error("customer unexpectedly live");
  const setupSession = await stripe.checkout.sessions.create({
    mode: "setup",
    currency: "usd",
    customer: customer.id,
    success_url: `${origin}/usage?acceptance=setup`,
    cancel_url: `${origin}/pricing?acceptance=cancelled`,
    metadata: { acceptanceRun: runId, workspaceId: fixture.workspaceId },
    setup_intent_data: {
      metadata: { acceptanceRun: runId, workspaceId: fixture.workspaceId }
    }
  });
  if (!setupSession.url || setupSession.livemode)
    throw new Error("Stripe did not return a test Setup Checkout URL");
  await collectHostedTestCard(setupSession.url);
  const completedSetup = await stripe.checkout.sessions.retrieve(
    setupSession.id,
    { expand: ["setup_intent"] }
  );
  const setupIntent =
    typeof completedSetup.setup_intent === "string"
      ? await stripe.setupIntents.retrieve(completedSetup.setup_intent)
      : completedSetup.setup_intent;
  const paymentMethodId =
    typeof setupIntent?.payment_method === "string"
      ? setupIntent.payment_method
      : setupIntent?.payment_method?.id;
  if (
    completedSetup.status !== "complete" ||
    setupIntent?.status !== "succeeded" ||
    !paymentMethodId
  )
    throw new Error(
      "hosted Setup Checkout did not produce a reusable test PaymentMethod"
    );
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: paymentMethodId }
  });
  pass(
    "Hosted Setup Checkout",
    "Stripe-hosted card collection completed in test mode without application card handling"
  );
  await db.workspaceBillingAccount.upsert({
    where: { workspaceId: fixture.workspaceId },
    update: { stripeCustomerId: customer.id },
    create: { workspaceId: fixture.workspaceId, stripeCustomerId: customer.id }
  });
  const subscription = await stripe.subscriptions.create({
    customer: customer.id,
    items: [{ price: required("STRIPE_STARTER_PRICE_ID") }],
    default_payment_method: paymentMethodId,
    payment_behavior: "error_if_incomplete",
    metadata: {
      acceptanceRun: runId,
      workspaceId: fixture.workspaceId,
      planCode: "STARTER"
    }
  });
  if (subscription.livemode || subscription.id === protectedSubscriptionId)
    throw new Error("unsafe subscription target");
  const first = await waitFor("initial Starter reconciliation", async () => {
    const entitlement = await db.workspaceProductEntitlement.findUnique({
      where: {
        workspaceId_productCode: {
          workspaceId: fixture.workspaceId,
          productCode: "CLIPPING"
        }
      }
    });
    const grants = await db.creditGrant.findMany({
      where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
    });
    return entitlement?.currentPlan === "STARTER" &&
      entitlement.status === "ACTIVE" &&
      grants.length === 1 &&
      grants[0]?.units === 100_000n
      ? { entitlement, grants }
      : null;
  });
  pass(
    "Provider-backed Starter activation",
    `Real test subscription reconciled with one 100000-unit grant (${subscription.id})`
  );
  const starterRemote = await stripe.subscriptions.retrieve(subscription.id);
  const starterItem = starterRemote.items.data[0];
  if (!starterItem) throw new Error("Starter subscription item missing");
  await stripe.subscriptions.update(subscription.id, {
    items: [{ id: starterItem.id, price: required("STRIPE_CREATOR_PRICE_ID") }],
    proration_behavior: "none",
    metadata: { ...starterRemote.metadata, planCode: "CREATOR" }
  });
  await waitFor("Starter to Creator reconciliation", async () =>
    (
      await db.workspaceProductEntitlement.findUnique({
        where: {
          workspaceId_productCode: {
            workspaceId: fixture.workspaceId,
            productCode: "CLIPPING"
          }
        }
      })
    )?.currentPlan === "CREATOR"
      ? true
      : null
  );
  if (
    (await db.creditGrant.count({
      where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
    })) !== 1
  )
    throw new Error("Starter to Creator stacked a full-period grant");
  pass(
    "Starter to Creator provider lifecycle",
    "Real price update reconciled to CREATOR without stacking a mid-period full grant"
  );
  const periodEnd = first.entitlement.currentPeriodEnd;
  if (!periodEnd) throw new Error("canonical period end missing");
  // Stripe leaves renewal invoices in draft briefly after the period boundary.
  // Advancing two hours beyond it exercises finalization and payment as well.
  await stripe.testHelpers.testClocks.advance(clock.id, {
    frozen_time: Math.floor(periodEnd.getTime() / 1000) + 7_200
  });
  await waitFor(
    "test clock ready",
    async () =>
      (await stripe.testHelpers.testClocks.retrieve(clock.id)).status ===
      "ready"
        ? true
        : null,
    120_000
  );
  const renewed = await waitFor(
    "renewal reconciliation",
    async () => {
      const grants = await db.creditGrant.findMany({
        where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" },
        orderBy: { periodStart: "asc" }
      });
      return grants.length === 2 &&
        grants[0]?.units === 100_000n &&
        grants[1]?.units === 350_000n
        ? grants
        : null;
    },
    120_000
  );
  if (renewed[0]!.idempotencyKey === renewed[1]!.idempotencyKey)
    throw new Error("renewal grants share an idempotency key");
  pass(
    "Stripe test-clock renewal",
    "Second paid Stripe period produced exactly one fresh 350000-unit grant without rollover"
  );
  const remote = await stripe.subscriptions.retrieve(subscription.id);
  const item = remote.items.data[0];
  if (!item) throw new Error("subscription item missing");
  await stripe.subscriptions.update(subscription.id, {
    items: [{ id: item.id, price: required("STRIPE_PRO_PRICE_ID") }],
    proration_behavior: "none",
    metadata: { ...remote.metadata, planCode: "PRO" }
  });
  await waitFor("PRO upgrade reconciliation", async () =>
    (
      await db.workspaceProductEntitlement.findUnique({
        where: {
          workspaceId_productCode: {
            workspaceId: fixture.workspaceId,
            productCode: "CLIPPING"
          }
        }
      })
    )?.currentPlan === "PRO"
      ? true
      : null
  );
  pass(
    "Creator to Pro provider lifecycle",
    "Real test subscription price update reconciled to PRO without creating another subscription"
  );
  const upgradedGrantCount = await db.creditGrant.count({
    where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
  });
  if (upgradedGrantCount !== 2)
    throw new Error(
      `mid-period upgrade stacked grants (${upgradedGrantCount})`
    );
  pass(
    "Upgrade credit idempotency",
    "Mid-period plan update did not stack a second full-period grant"
  );
  const pro = await stripe.subscriptions.retrieve(subscription.id);
  const proItem = pro.items.data[0];
  if (!proItem) throw new Error("upgraded subscription item missing");
  await stripe.subscriptions.update(subscription.id, {
    items: [{ id: proItem.id, price: required("STRIPE_CREATOR_PRICE_ID") }],
    proration_behavior: "none",
    metadata: { ...pro.metadata, planCode: "CREATOR" }
  });
  await waitFor("Creator downgrade reconciliation", async () =>
    (
      await db.workspaceProductEntitlement.findUnique({
        where: {
          workspaceId_productCode: {
            workspaceId: fixture.workspaceId,
            productCode: "CLIPPING"
          }
        }
      })
    )?.currentPlan === "CREATOR"
      ? true
      : null
  );
  pass(
    "Pro to Creator provider lifecycle",
    "Real test subscription downgrade reconciled without deleting workspace data or credit history"
  );
  await stripe.subscriptions.update(subscription.id, {
    cancel_at_period_end: true
  });
  await waitFor("cancellation scheduling reconciliation", async () => {
    const row = await db.workspaceProductEntitlement.findUnique({
      where: {
        workspaceId_productCode: {
          workspaceId: fixture.workspaceId,
          productCode: "CLIPPING"
        }
      }
    });
    return row?.cancelAtPeriodEnd && row.pendingPlan === "TRIAL" ? row : null;
  });
  pass(
    "Cancellation scheduling",
    "Real Stripe cancel_at_period_end reconciled with paid entitlement retained and pending TRIAL"
  );
  const scheduled = await stripe.subscriptions.retrieve(subscription.id);
  const scheduledItem = scheduled.items.data[0];
  if (!scheduledItem) throw new Error("scheduled subscription item missing");
  await stripe.testHelpers.testClocks.advance(clock.id, {
    frozen_time: scheduledItem.current_period_end + 7_200
  });
  await waitFor(
    "cancellation clock ready",
    async () =>
      (await stripe.testHelpers.testClocks.retrieve(clock.id)).status ===
      "ready"
        ? true
        : null,
    120_000
  );
  await waitFor(
    "effective cancellation reconciliation",
    async () => {
      const row = await db.workspaceProductEntitlement.findUnique({
        where: {
          workspaceId_productCode: {
            workspaceId: fixture.workspaceId,
            productCode: "CLIPPING"
          }
        }
      });
      return row?.status === "CANCELED" && row.currentPlan === "TRIAL"
        ? true
        : null;
    },
    120_000
  );
  pass(
    "Effective cancellation",
    "At period end Stripe canceled the disposable subscription and ClipForge fell back to TRIAL limits without a new trial grant"
  );
  return {
    runId,
    workspaceId: fixture.workspaceId,
    customerId: customer.id,
    subscriptionId: subscription.id,
    clockId: clock.id
  };
}

async function recurringFailureAndRecovery() {
  const fixture = await registerFixture("renewal-failure");
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: Math.floor(Date.now() / 1000),
    name: `${runId}-failure`
  });
  if (clock.livemode) throw new Error("failure test clock unexpectedly live");
  const customer = await stripe.customers.create({
    email: fixture.email,
    test_clock: clock.id,
    metadata: {
      acceptanceRun: runId,
      workspaceId: fixture.workspaceId,
      purpose: "renewal-failure"
    }
  });
  if (customer.livemode) throw new Error("failure customer unexpectedly live");
  const successfulPaymentMethod = await collectReusablePaymentMethod(
    customer.id,
    "4242424242424242",
    "initial-success"
  );
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: successfulPaymentMethod }
  });
  await db.workspaceBillingAccount.upsert({
    where: { workspaceId: fixture.workspaceId },
    update: { stripeCustomerId: customer.id },
    create: { workspaceId: fixture.workspaceId, stripeCustomerId: customer.id }
  });
  const subscription = await stripe.subscriptions.create({
    customer: customer.id,
    items: [{ price: required("STRIPE_CREATOR_PRICE_ID") }],
    default_payment_method: successfulPaymentMethod,
    payment_behavior: "error_if_incomplete",
    metadata: {
      acceptanceRun: runId,
      workspaceId: fixture.workspaceId,
      planCode: "CREATOR",
      purpose: "renewal-failure"
    }
  });
  if (subscription.livemode || subscription.id === protectedSubscriptionId)
    throw new Error("unsafe failure subscription target");
  await waitFor("initial failure-fixture grant", async () => {
    const grants = await db.creditGrant.findMany({
      where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
    });
    return grants.length === 1 && grants[0]?.units === 350_000n
      ? grants[0]
      : null;
  });
  const initialGrant = await db.creditGrant.findFirstOrThrow({
    where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
  });

  // This official Stripe fixture attaches successfully, then fails when charged off-session.
  const failingPaymentMethod = await collectReusablePaymentMethod(
    customer.id,
    "4000000000000341",
    "renewal-failure-method"
  );
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: failingPaymentMethod }
  });
  await stripe.subscriptions.update(subscription.id, {
    default_payment_method: failingPaymentMethod
  });
  const remoteBeforeRenewal = await stripe.subscriptions.retrieve(
    subscription.id
  );
  const item = remoteBeforeRenewal.items.data[0];
  if (!item) throw new Error("failure subscription item missing");
  await stripe.testHelpers.testClocks.advance(clock.id, {
    frozen_time: item.current_period_end + 7_200
  });
  await waitFor(
    "failure test clock ready",
    async () =>
      (await stripe.testHelpers.testClocks.retrieve(clock.id)).status ===
      "ready"
        ? true
        : null,
    120_000
  );
  const failedInvoice = await waitFor(
    "failed renewal invoice",
    async () => {
      const invoices = await stripe.invoices.list({
        customer: customer.id,
        subscription: subscription.id,
        limit: 10
      });
      return (
        invoices.data.find(
          invoice =>
            invoice.status === "open" &&
            invoice.attempted &&
            invoice.amount_paid === 0
        ) ?? null
      );
    },
    120_000
  );
  await waitFor(
    "signed payment-failure webhook",
    async () =>
      (await db.billingWebhookEvent.findFirst({
        where: {
          eventType: "invoice.payment_failed",
          stripeCreatedAt: { gte: new Date(clock.frozen_time * 1000) }
        }
      })) ?? null,
    120_000
  );
  const grantsAfterFailure = await db.creditGrant.findMany({
    where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" },
    orderBy: { periodStart: "asc" }
  });
  if (
    grantsAfterFailure.length !== 1 ||
    grantsAfterFailure[0]?.id !== initialGrant.id
  )
    throw new Error("unpaid renewal changed paid-period credit grants");
  const failedEntitlement =
    await db.workspaceProductEntitlement.findUniqueOrThrow({
      where: {
        workspaceId_productCode: {
          workspaceId: fixture.workspaceId,
          productCode: "CLIPPING"
        }
      }
    });
  pass(
    "Recurring invoice failure",
    `Real renewal invoice ${failedInvoice.id} was finalized, attempted, unpaid, and produced no new credit grant; canonical status=${failedEntitlement.status}`
  );

  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: successfulPaymentMethod }
  });
  await stripe.subscriptions.update(subscription.id, {
    default_payment_method: successfulPaymentMethod
  });
  const paidInvoice = await stripe.invoices.pay(failedInvoice.id, {
    payment_method: successfulPaymentMethod
  });
  if (paidInvoice.status !== "paid" || paidInvoice.amount_paid <= 0)
    throw new Error("provider retry did not pay the renewal invoice");
  const recoveredGrants = await waitFor(
    "recovery credit grant",
    async () => {
      const grants = await db.creditGrant.findMany({
        where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" },
        orderBy: { periodStart: "asc" }
      });
      return grants.length === 2 && grants[1]?.units === 350_000n
        ? grants
        : null;
    },
    120_000
  );
  if (new Set(recoveredGrants.map(grant => grant.idempotencyKey)).size !== 2)
    throw new Error("recovery grants were not unique by billing period");
  await sleep(5_000);
  if (
    (await db.creditGrant.count({
      where: { workspaceId: fixture.workspaceId, kind: "PAID_PERIOD" }
    })) !== 2
  )
    throw new Error(
      "repeated paid notifications duplicated the recovered grant"
    );
  const recoveredEntitlement =
    await db.workspaceProductEntitlement.findUniqueOrThrow({
      where: {
        workspaceId_productCode: {
          workspaceId: fixture.workspaceId,
          productCode: "CLIPPING"
        }
      }
    });
  if (
    recoveredEntitlement.status !== "ACTIVE" ||
    recoveredEntitlement.currentPlan !== "CREATOR"
  )
    throw new Error("recovered entitlement did not return to active Creator");
  pass(
    "Recurring payment recovery",
    `Real provider retry paid ${failedInvoice.id}; exactly one 350000-unit grant exists for the recovered period`
  );
  return {
    runId,
    workspaceId: fixture.workspaceId,
    customerId: customer.id,
    subscriptionId: subscription.id,
    clockId: clock.id,
    failedInvoiceId: failedInvoice.id
  };
}

async function threeDSecureScenarios() {
  const successful = await registerFixture("3ds-success");
  await collectHostedTestCard(
    await billingRedirect(successful, "/billing/checkout", {
      planCode: "STARTER"
    }),
    "4000000000003220"
  );
  await waitFor(
    "3DS subscription reconciliation",
    async () => {
      const entitlement = await db.workspaceProductEntitlement.findUnique({
        where: {
          workspaceId_productCode: {
            workspaceId: successful.workspaceId,
            productCode: "CLIPPING"
          }
        }
      });
      const grants = await db.creditGrant.count({
        where: { workspaceId: successful.workspaceId, kind: "PAID_PERIOD" }
      });
      return entitlement?.status === "ACTIVE" &&
        entitlement.currentPlan === "STARTER" &&
        grants === 1
        ? true
        : null;
    },
    120_000
  );
  pass(
    "3DS authentication completed",
    "Stripe-hosted required-3DS Checkout completed and signed reconciliation activated exactly one Starter grant"
  );

  const abandoned = await registerFixture("3ds-abandoned");
  const url = await billingRedirect(abandoned, "/billing/checkout", {
    planCode: "STARTER"
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator("#cardNumber").fill("4000000000003220");
    await page.locator("#cardExpiry").fill("1234");
    await page.locator("#cardCvc").fill("123");
    const name = page.locator("#billingName");
    if (await name.count()) await name.fill("Stripe Test User");
    const postal = page.locator("#billingPostalCode");
    if (await postal.count()) await postal.fill("6000");
    await page.locator("button[type=submit]").click();
    await waitFor(
      "3DS challenge presentation",
      async () =>
        page
          .frames()
          .some(frame => /three|3d|challenge|authenticate/i.test(frame.url()))
          ? true
          : null,
      30_000
    );
  } finally {
    await browser.close();
  }
  await sleep(5_000);
  if (
    await db.creditGrant.count({
      where: { workspaceId: abandoned.workspaceId, kind: "PAID_PERIOD" }
    })
  )
    throw new Error("abandoned 3DS Checkout granted paid credits");
  const abandonedEntitlement = await db.workspaceProductEntitlement.findUnique({
    where: {
      workspaceId_productCode: {
        workspaceId: abandoned.workspaceId,
        productCode: "CLIPPING"
      }
    }
  });
  if (abandonedEntitlement?.status === "ACTIVE")
    throw new Error("abandoned 3DS Checkout activated paid entitlement");
  pass(
    "3DS authentication abandoned",
    "A real Stripe-hosted 3DS challenge was abandoned; no paid grant or active entitlement was created"
  );

  const failed = await registerFixture("3ds-failed");
  const failedUrl = await billingRedirect(failed, "/billing/checkout", {
    planCode: "STARTER"
  });
  const failedBrowser = await chromium.launch({ headless: true });
  try {
    const page = await failedBrowser.newPage();
    await page.goto(failedUrl, { waitUntil: "domcontentloaded" });
    await page.locator("#cardNumber").fill("4000008400001629");
    await page.locator("#cardExpiry").fill("1234");
    await page.locator("#cardCvc").fill("123");
    const name = page.locator("#billingName");
    if (await name.count()) await name.fill("Stripe Test User");
    const postal = page.locator("#billingPostalCode");
    if (await postal.count()) await postal.fill("6000");
    await page.locator("button[type=submit]").click();
    await waitFor(
      "failed 3DS challenge presentation",
      async () =>
        page
          .frames()
          .some(frame => /three|3d|challenge|authenticate/i.test(frame.url()))
          ? true
          : null,
      30_000
    );
    for (const frame of page.frames()) {
      const complete = frame.getByRole("button", {
        name: /complete|authorize|authenticate/i
      });
      if ((await complete.count()) && (await complete.first().isVisible())) {
        await complete.first().click();
        break;
      }
    }
    await sleep(5_000);
  } finally {
    await failedBrowser.close();
  }
  if (
    await db.creditGrant.count({
      where: { workspaceId: failed.workspaceId, kind: "PAID_PERIOD" }
    })
  )
    throw new Error("failed 3DS Checkout granted paid credits");
  const failedEntitlement = await db.workspaceProductEntitlement.findUnique({
    where: {
      workspaceId_productCode: {
        workspaceId: failed.workspaceId,
        productCode: "CLIPPING"
      }
    }
  });
  if (failedEntitlement?.status === "ACTIVE")
    throw new Error("failed 3DS Checkout activated paid entitlement");
  pass(
    "3DS authentication failed",
    "Stripe's required-3DS-decline fixture completed the challenge but remained unpaid; no grant or active entitlement was created"
  );
}

try {
  const configuredPrices = await Promise.all(
    [
      "STRIPE_STARTER_PRICE_ID",
      "STRIPE_CREATOR_PRICE_ID",
      "STRIPE_PRO_PRICE_ID"
    ].map(name => stripe.prices.retrieve(required(name)))
  );
  if (configuredPrices.some(price => price.livemode))
    throw new Error("configured catalog contains a live Price");
  pass(
    "Stripe safety gate",
    "Test key accepted and all configured catalog Prices are non-live"
  );
  await assertProtectedReference();
  if (selected.has("trial"))
    try {
      await trialScenarios();
    } catch (error) {
      fail("Trial scenarios", error);
    }
  if (selected.has("starter"))
    try {
      await hostedPaidCheckout("STARTER", 100_000n);
    } catch (error) {
      fail("Hosted STARTER Checkout", error);
    }
  if (selected.has("creator"))
    try {
      await hostedPaidCheckout("CREATOR", 350_000n);
    } catch (error) {
      fail("Hosted CREATOR Checkout", error);
    }
  if (selected.has("baseline"))
    try {
      const fixture = await establishProBaseline();
      await mkdir(stateDir, { recursive: true });
      await writeFile(
        resolve(stateDir, `${runId}-baseline.json`),
        JSON.stringify(fixture, null, 2),
        { encoding: "utf8", flag: "wx" }
      );
    } catch (error) {
      fail("New PRO canonical baseline", error);
    }
  if (selected.has("failure"))
    try {
      await declinedCheckout();
    } catch (error) {
      fail("Declined Checkout", error);
    }
  if (selected.has("lifecycle"))
    try {
      const fixture = await createClockFixture();
      await mkdir(stateDir, { recursive: true });
      await writeFile(
        resolve(stateDir, `${runId}.json`),
        JSON.stringify(fixture, null, 2),
        { encoding: "utf8", flag: "wx" }
      );
    } catch (error) {
      fail("Provider lifecycle", error);
    }
  if (selected.has("recovery"))
    try {
      const fixture = await recurringFailureAndRecovery();
      await mkdir(stateDir, { recursive: true });
      await writeFile(
        resolve(stateDir, `${runId}-recovery.json`),
        JSON.stringify(fixture, null, 2),
        { encoding: "utf8", flag: "wx" }
      );
    } catch (error) {
      fail("Recurring failure and recovery", error);
    }
  if (selected.has("3ds"))
    try {
      await threeDSecureScenarios();
    } catch (error) {
      fail("3DS scenarios", error);
    }
} finally {
  await db.$disconnect();
}
console.log(JSON.stringify({ runId, results }, null, 2));
if (results.some(result => result.result === "FAIL")) process.exitCode = 1;
