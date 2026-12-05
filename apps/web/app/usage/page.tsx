"use client";
import { useEffect, useState } from "react";
import {
  AppShell,
  Alert,
  PageHeader,
  Skeleton,
  StatusBadge
} from "../components/product-ui";
import { Icon } from "../components/icons";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  dev = process.env.NEXT_PUBLIC_AUTH_MODE === "dev";
type Entry = { used: string; reserved: string; limit: string | null };
type Usage = {
  periodEnd: string;
  policyVersion: string;
  usage: {
    videoSecondsProcessed: Entry;
    workflowRuns: Entry;
    finalClipsGenerated: Entry;
    finalOutputSeconds: Entry;
    editRenderSeconds: Entry;
    storageBytes: Entry;
  };
  activeWorkflows: number;
  maxConcurrentWorkflows: number | null;
};
type Billing = {
  account: {
    currentPlan: string;
    pendingPlan: string | null;
    status: string;
    currentPeriodEnd: string | null;
  };
  credits: {
    grantedUnits: string;
    consumedUnits: string;
    reservedUnits: string;
    availableUnits: string;
  };
};
const duration = (v: string) => `${(Number(v) / 60).toFixed(1)} min`,
  bytes = (v: string) => `${(Number(v) / 1_000_000_000).toFixed(2)} GB`,
  credit = (v: string) => (Number(v) / 1000).toLocaleString();
export default function UsagePage() {
  const [data, setData] = useState<Usage | null>(null),
    [billing, setBilling] = useState<Billing | null>(null),
    [error, setError] = useState(""),
    [workspace, setWorkspace] = useState(""),
    [user, setUser] = useState("dev-user-a");
  useEffect(() => {
    const params = new URLSearchParams(location.search),
      selected =
        params.get("workspace") ?? localStorage.getItem("clip-workspace") ?? "",
      selectedUser = params.get("user") ?? "dev-user-a";
    setWorkspace(selected);
    setUser(selectedUser);
    if (!selected) return;
    const headers: Record<string, string> = { "x-workspace-id": selected };
    if (dev) headers["x-dev-user-id"] = selectedUser;
    void Promise.all([
      fetch(`${api}/workspaces/${selected}/usage`, {
        credentials: "include",
        headers
      }),
      fetch(`${api}/billing/summary`, { credentials: "include", headers })
    ])
      .then(async ([usageResponse, billingResponse]) => {
        if (usageResponse.status === 401 && !dev) {
          location.assign("/login");
          return;
        }
        if (!usageResponse.ok)
          throw new Error(`Usage request failed (${usageResponse.status})`);
        setData((await usageResponse.json()) as Usage);
        if (billingResponse.ok)
          setBilling((await billingResponse.json()) as Billing);
      })
      .catch(v =>
        setError(v instanceof Error ? v.message : "Unable to load usage")
      );
  }, []);
  async function portal() {
    const headers: Record<string, string> = {
      "x-workspace-id": workspace,
      origin: location.origin
    };
    if (dev) headers["x-dev-user-id"] = user;
    const response = await fetch(`${api}/billing/portal`, {
      method: "POST",
      credentials: "include",
      headers
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.message ?? "Unable to open billing");
      return;
    }
    location.assign(body.url);
  }
  const rows = data
    ? [
        {
          name: "Processing time",
          icon: "video" as const,
          value: duration(data.usage.videoSecondsProcessed.used),
          raw: data.usage.videoSecondsProcessed
        },
        {
          name: "Workflow runs",
          icon: "sparkles" as const,
          value: data.usage.workflowRuns.used,
          raw: data.usage.workflowRuns
        },
        {
          name: "Final clips",
          icon: "play" as const,
          value: data.usage.finalClipsGenerated.used,
          raw: data.usage.finalClipsGenerated
        },
        {
          name: "Final output",
          icon: "clock" as const,
          value: duration(data.usage.finalOutputSeconds.used),
          raw: data.usage.finalOutputSeconds
        },
        {
          name: "Edit rendering",
          icon: "edit" as const,
          value: duration(data.usage.editRenderSeconds.used),
          raw: data.usage.editRenderSeconds
        },
        {
          name: "Storage",
          icon: "projects" as const,
          value: bytes(data.usage.storageBytes.used),
          raw: data.usage.storageBytes
        }
      ]
    : [];
  const high = data?.policyVersion === "internal-owner-quota-v1";
  return (
    <AppShell workspace={workspace} user={user} dev={dev}>
      <main className="workspace-main">
        <PageHeader
          eyebrow="Workspace"
          title="Usage and limits"
          description={
            data
              ? `Operational usage window ends on ${new Date(data.periodEnd).toLocaleDateString()} (UTC). Paid AI credits follow your separate subscription billing period below.`
              : "Review real workspace consumption and processing capacity."
          }
        />
        {error && <Alert>{error}</Alert>}
        {billing && (
          <section className="panel billing-summary">
            <div>
              <p className="eyebrow">Current plan</p>
              <h2>
                {high
                  ? "Unlimited — Internal Admin"
                  : billing.account.currentPlan}
              </h2>
              {!high && (
                <StatusBadge
                  status={
                    billing.account.status === "NONE"
                      ? "NOT ACTIVATED"
                      : billing.account.status
                  }
                />
              )}
              <p>
                {high
                  ? "Internal workloads do not consume commercial AI credits."
                  : `${credit(billing.credits.availableUnits)} AI credits available${billing.account.currentPeriodEnd ? ` until ${new Date(billing.account.currentPeriodEnd).toLocaleDateString()}` : ""}`}
              </p>
              {!high && (
                <p className="usage-note">
                  {billing.account.currentPlan === "TRIAL"
                    ? "Trial credits are lifetime-only and never renew. No automatic subscription."
                    : "Paid credits replenish on a successfully paid subscription period, without rollover. Operational usage limits have a separate UTC period."}
                </p>
              )}
              {billing.account.pendingPlan && (
                <p>
                  Changes to {billing.account.pendingPlan} on{" "}
                  {billing.account.currentPeriodEnd
                    ? new Date(
                        billing.account.currentPeriodEnd
                      ).toLocaleDateString()
                    : "the current period end"}
                  .
                </p>
              )}
            </div>
            <div className="header-actions">
              {!high && (
                <a
                  className="button secondary"
                  href={`/pricing?workspace=${workspace}${dev ? `&user=${user}` : ""}`}
                >
                  View plans
                </a>
              )}
              {!high && billing.account.status !== "NONE" && (
                <button onClick={() => void portal()}>Manage billing</button>
              )}
            </div>
          </section>
        )}
        {!data && !error ? (
          <div className="panel">
            <Skeleton lines={5} />
          </div>
        ) : (
          data && (
            <>
              <section className="usage-grid">
                {rows.map(row => {
                  const ratio = row.raw.limit
                    ? Math.min(
                        100,
                        (Number(row.raw.used) / Number(row.raw.limit)) * 100
                      )
                    : 0;
                  return (
                    <article className="card usage-card" key={row.name}>
                      <span className="empty-icon" style={{ margin: 0 }}>
                        <Icon name={row.icon} />
                      </span>
                      <p className="eyebrow" style={{ marginTop: 14 }}>
                        {row.name}
                      </p>
                      <div className="metric">{row.value}</div>
                      <p className="usage-note">
                        {row.raw.limit
                          ? high
                            ? "High development limit"
                            : `${row.name === "Processing time" || row.name === "Final output" || row.name === "Edit rendering" ? duration(row.raw.limit) : row.name === "Storage" ? bytes(row.raw.limit) : row.raw.limit} limit`
                          : "No configured limit"}
                        {Number(row.raw.reserved) > 0
                          ? ` · ${row.raw.reserved} reserved`
                          : ""}
                      </p>
                      {row.raw.limit && (
                        <div className="meter">
                          <span style={{ width: `${ratio}%` }} />
                        </div>
                      )}
                    </article>
                  );
                })}
              </section>
              <section className="panel" style={{ marginTop: 18 }}>
                <div className="section-head">
                  <div>
                    <h2>Concurrent processing</h2>
                    <p>Workflows currently using processing capacity</p>
                  </div>
                  <strong>
                    {data.activeWorkflows} /{" "}
                    {data.maxConcurrentWorkflows ?? "Unlimited"}
                  </strong>
                </div>
                <div className="meter">
                  <span
                    style={{
                      width: data.maxConcurrentWorkflows
                        ? `${Math.min(100, (data.activeWorkflows / data.maxConcurrentWorkflows) * 100)}%`
                        : "0%"
                    }}
                  />
                </div>
              </section>
              <table
                style={{
                  position: "absolute",
                  width: 1,
                  height: 1,
                  overflow: "hidden",
                  clip: "rect(0 0 0 0)"
                }}
              >
                <tbody>
                  {rows.map(row => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td>{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )
        )}
      </main>
    </AppShell>
  );
}
