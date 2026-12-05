"use client";
import { useEffect, useState } from "react";
import { PageHeader } from "../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
type Dashboard = {
  administrator: string;
  mfa: string;
  entitlement: string;
  api: string;
  database: string;
  redis: string;
  worker: { status?: string; workerId?: string; heartbeatAt?: string };
  queue: { queued: number; running: number; failed: number };
  recentFailures: Array<{
    id: string;
    type: string;
    lastErrorCode: string | null;
    failedAt: string | null;
  }>;
};
export default function Admin() {
  const [data, setData] = useState<Dashboard | null>(null),
    [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => {
    void fetch(`${api}/admin`, { credentials: "include" })
      .then(r => {
        if (!r.ok) {
          location.replace("/admin/login");
          throw new Error();
        }
        return r.json();
      })
      .then(value => setData(value as Dashboard))
      .catch(() => {});
  }, []);
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    const response = await fetch(`${api}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: { origin: location.origin }
    });
    if (response.ok) location.replace("/admin/login");
    else setLoggingOut(false);
  }
  return (
    <main className="page">
      <PageHeader
        eyebrow="Restricted operations"
        title="System administration"
        description="Live operational state. Unavailable metrics are not a healthy signal."
      />
      {data && (
        <>
          <dl>
            <dt>Administrator</dt>
            <dd>{data.administrator}</dd>
            <dt>MFA</dt>
            <dd>{data.mfa}</dd>
            <dt>Entitlement</dt>
            <dd>{data.entitlement}</dd>
            <dt>API</dt>
            <dd>{data.api}</dd>
            <dt>Database</dt>
            <dd>{data.database}</dd>
            <dt>Redis</dt>
            <dd>{data.redis}</dd>
            <dt>Worker</dt>
            <dd>
              {data.worker.workerId
                ? `Active: ${data.worker.workerId}`
                : (data.worker.status ?? "unavailable")}
            </dd>
            <dt>Queue</dt>
            <dd>
              {data.queue.queued} queued · {data.queue.running} running ·{" "}
              {data.queue.failed} failed
            </dd>
            <dt>Recent failures</dt>
            <dd>{data.recentFailures.length}</dd>
          </dl>
          <button disabled={loggingOut} onClick={() => void logout()}>
            {loggingOut ? "Logging out…" : "Log out"}
          </button>
        </>
      )}
    </main>
  );
}
