"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  AppShell,
  PageHeader,
  Skeleton,
  Alert
} from "../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
type Session = {
  id: string;
  current: boolean;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  assurance: string;
};
type Data = {
  mfaEnabled: boolean;
  recoveryCodesRemaining: number;
  sessions: Session[];
  events: Array<{ type: string; createdAt: string }>;
};
type Setup = { manualKey: string; qrCodeDataUrl: string };
export default function Security() {
  const [data, setData] = useState<Data | null>(null),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [stepped, setStepped] = useState(false),
    [replacement, setReplacement] = useState<Setup | null>(null),
    [codes, setCodes] = useState<string[] | null>(null),
    [message, setMessage] = useState("");
  const load = useCallback(
    () =>
      fetch(`${api}/auth/security`, { credentials: "include" })
        .then(r => (r.ok ? r.json() : Promise.reject()))
        .then(setData)
        .catch(() => location.replace("/login")),
    []
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function post(path: string, body: unknown = {}) {
    const r = await fetch(`${api}${path}`, {
        method: "POST",
        credentials: "include",
        headers: {
          "content-type": "application/json",
          origin: location.origin
        },
        body: JSON.stringify(body)
      }),
      value = await r.json().catch(() => ({}));
    if (!r.ok)
      throw new Error(
        (value as { message?: string }).message ?? "Security operation failed."
      );
    return value;
  }
  async function stepUp(e: FormEvent) {
    e.preventDefault();
    try {
      await post("/auth/security/step-up", { password, code });
      setPassword("");
      setCode("");
      setStepped(true);
      setMessage("Sensitive actions unlocked briefly.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Verification failed.");
    }
  }
  async function regenerate() {
    const value = (await post("/auth/security/recovery-codes/regenerate")) as {
      recoveryCodes: string[];
    };
    setCodes(value.recoveryCodes);
    setStepped(false);
    await load();
  }
  async function startReplacement() {
    setReplacement(
      (await post("/auth/security/authenticator/replacement")) as Setup
    );
  }
  async function confirmReplacement() {
    const value = (await post(
      "/auth/security/authenticator/replacement/confirm",
      { code }
    )) as { recoveryCodes: string[] };
    setCodes(value.recoveryCodes);
    setReplacement(null);
    setStepped(false);
    setCode("");
    await load();
  }
  if (!data)
    return (
      <AppShell>
        <main className="page">
          <Skeleton />
        </main>
      </AppShell>
    );
  return (
    <AppShell>
      <main className="page">
        <PageHeader
          eyebrow="Account"
          title="Security"
          description="Manage mandatory authentication and active sessions."
        />
        <section className="panel">
          <h2>Authenticator</h2>
          <p>
            <strong>
              {data.mfaEnabled ? "Enabled — mandatory" : "Enrollment required"}
            </strong>{" "}
            · {data.recoveryCodesRemaining} recovery codes remain.
          </p>
          {!stepped && (
            <form onSubmit={stepUp}>
              <label>
                Current password
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.currentTarget.value)}
                />
              </label>
              <label>
                Fresh authenticator code
                <input
                  autoComplete="one-time-code"
                  value={code}
                  onChange={e => setCode(e.currentTarget.value)}
                />
              </label>
              <button>Verify sensitive action</button>
            </form>
          )}
          {stepped && (
            <div className="button-row">
              <button onClick={() => void startReplacement()}>
                Replace authenticator
              </button>
              <button onClick={() => void regenerate()}>
                Regenerate recovery codes
              </button>
              <button
                onClick={() =>
                  void post("/auth/security/sessions/revoke-others").then(load)
                }
              >
                Revoke other sessions
              </button>
            </div>
          )}
          {replacement && (
            <div>
              <img
                src={replacement.qrCodeDataUrl}
                alt="Replacement authenticator QR code"
                width="220"
                height="220"
              />
              <p>
                <code>{replacement.manualKey}</code>
              </p>
              <label>
                New authenticator code
                <input
                  value={code}
                  onChange={e => setCode(e.currentTarget.value)}
                />
              </label>
              <button onClick={() => void confirmReplacement()}>
                Activate replacement
              </button>
            </div>
          )}
          {codes && (
            <>
              <h3>Save these new recovery codes</h3>
              <pre>{codes.join("\n")}</pre>
            </>
          )}
          {message && <Alert kind="info">{message}</Alert>}
        </section>
        <section className="panel">
          <h2>Active sessions</h2>
          {data.sessions.map(s => (
            <article key={s.id}>
              <strong>
                {s.current
                  ? "Current session"
                  : s.assurance.replaceAll("_", " ")}
              </strong>
              <p>
                {s.userAgent ?? "Unknown device"} · last active{" "}
                {new Date(s.lastSeenAt).toLocaleString()} · expires{" "}
                {new Date(s.expiresAt).toLocaleString()}
              </p>
              {!s.current && (
                <button
                  onClick={() =>
                    void post("/auth/security/sessions/revoke", {
                      sessionId: s.id
                    }).then(load)
                  }
                >
                  Revoke
                </button>
              )}
            </article>
          ))}
        </section>
        <section className="panel">
          <h2>Recent security events</h2>
          {data.events.map((e, i) => (
            <p key={`${e.type}-${i}`}>
              {e.type.replaceAll("_", " ")} ·{" "}
              {new Date(e.createdAt).toLocaleString()}
            </p>
          ))}
        </section>
      </main>
    </AppShell>
  );
}
