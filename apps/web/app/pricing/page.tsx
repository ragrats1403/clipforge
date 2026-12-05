"use client";
import { useEffect, useMemo, useState } from "react";
import {
  AppShell,
  Alert,
  PageHeader,
  Skeleton
} from "../components/product-ui";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  dev = process.env.NEXT_PUBLIC_AUTH_MODE === "dev";
type Plan = {
  code: "TRIAL" | "STARTER" | "CREATOR" | "PRO";
  displayName: string;
  monthlyPriceCents: number;
  monthlyCreditUnits: string | null;
  lifetimeCreditUnits: string | null;
  storageBytes: string;
  workflowConcurrency: number;
  maxUploadBytes: string;
  popular: boolean;
};
const credits = (units: string | null) => (units ? Number(units) / 1000 : 0);
const gb = (bytes: string) => `${Number(bytes) / 1_000_000_000} GB`;

export default function PricingPage() {
  const [plans, setPlans] = useState<Plan[]>([]),
    [workspace, setWorkspace] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState("");
  const user = dev ? "dev-user-a" : "Creator",
    headers = useMemo(
      () => ({
        "content-type": "application/json",
        "x-workspace-id": workspace,
        ...(dev ? { "x-dev-user-id": user } : {})
      }),
      [workspace, user]
    );
  useEffect(() => {
    void fetch(`${api}/billing/plans`)
      .then(response =>
        response.ok
          ? response.json()
          : Promise.reject(new Error("Unable to load plans"))
      )
      .then(setPlans)
      .catch(value =>
        setError(
          value instanceof Error ? value.message : "Unable to load plans"
        )
      );
  }, []);
  async function action(path: string, planCode?: string) {
    setBusy(planCode ?? path);
    setError("");
    try {
      const init: RequestInit = {
        method: "POST",
        credentials: "include",
        headers: { ...headers, origin: location.origin }
      };
      if (planCode) init.body = JSON.stringify({ planCode });
      const response = await fetch(`${api}${path}`, init),
        body = (await response.json().catch(() => ({}))) as {
          url?: string;
          message?: string;
        };
      if (!response.ok)
        throw new Error(body.message ?? "Billing action failed");
      if (!body.url)
        throw new Error("Billing provider did not return a redirect.");
      location.assign(body.url);
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Billing action failed"
      );
      setBusy("");
    }
  }
  return (
    <AppShell
      workspace={workspace}
      user={user}
      dev={dev}
      onWorkspaceResolved={setWorkspace}
    >
      <main className="workspace-main">
        <PageHeader
          eyebrow="Plans"
          title="Choose the capacity that fits your work"
          description="Straightforward monthly AI credits with the same core creation quality on every paid plan."
        />
        {error && <Alert>{error}</Alert>}
        {plans.length === 0 && !error ? (
          <Skeleton lines={6} />
        ) : (
          <section className="pricing-grid">
            {plans.map(plan => (
              <article
                className={`panel pricing-card ${plan.popular ? "popular" : ""}`}
                key={plan.code}
              >
                {plan.popular && (
                  <span className="popular-label">Most popular</span>
                )}
                <p className="eyebrow">{plan.displayName}</p>
                <h2>
                  {plan.monthlyPriceCents === 0
                    ? "$0"
                    : `$${(plan.monthlyPriceCents / 100).toFixed(2)}`}
                  <small>{plan.monthlyPriceCents ? "/month" : ""}</small>
                </h2>
                <strong>
                  {plan.code === "TRIAL"
                    ? `${credits(plan.lifetimeCreditUnits)} lifetime AI credits`
                    : `${credits(plan.monthlyCreditUnits)} AI credits/month`}
                </strong>
                <ul>
                  <li>{gb(plan.storageBytes)} storage</li>
                  <li>
                    {plan.workflowConcurrency} concurrent workflow
                    {plan.workflowConcurrency === 1 ? "" : "s"}
                  </li>
                  <li>{gb(plan.maxUploadBytes)} maximum upload</li>
                  <li>
                    AI clipping, captions, Studio editor, and 1080p exports
                  </li>
                </ul>
                {plan.code === "TRIAL" ? (
                  <button
                    disabled={!workspace || Boolean(busy)}
                    onClick={() => void action("/billing/trial/setup")}
                  >
                    {busy === "/billing/trial/setup"
                      ? "Opening verification…"
                      : "Verify card for trial"}
                  </button>
                ) : (
                  <button
                    disabled={!workspace || Boolean(busy)}
                    onClick={() => void action("/billing/checkout", plan.code)}
                  >
                    {busy === plan.code
                      ? "Opening Checkout…"
                      : `Choose ${plan.displayName}`}
                  </button>
                )}
              </article>
            ))}
          </section>
        )}
        <p className="muted pricing-note">
          Paid credits reset each successful Stripe billing period and do not
          roll over. Trial credits are granted once and never renew. Existing
          media remains accessible after credits are exhausted.
        </p>
      </main>
    </AppShell>
  );
}
