"use client";
import { FormEvent, useEffect, useState } from "react";
import { AuthShell } from "../../components/auth-shell";
import { Alert } from "../../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
type Setup = { manualKey: string; qrCodeDataUrl: string };
export default function Setup2fa() {
  const [setup, setSetup] = useState<Setup | null>(null),
    [code, setCode] = useState(""),
    [codes, setCodes] = useState<string[] | null>(null),
    [ack, setAck] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    void fetch(`${api}/auth/mfa/enrollment`, {
      method: "POST",
      credentials: "include",
      headers: { origin: location.origin }
    })
      .then(async r => {
        if (!r.ok) throw new Error("Unable to start authenticator setup.");
        setSetup(await r.json());
      })
      .catch(e => setError(String(e.message)));
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await fetch(`${api}/auth/mfa/enrollment/confirm`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify({ code })
    });
    if (!r.ok) {
      setError("That code is invalid or expired.");
      return;
    }
    setCodes((await r.json()).recoveryCodes);
  }
  if (codes)
    return (
      <AuthShell
        title="Save your recovery codes"
        description="Each code works once. Store them somewhere private."
      >
        <pre className="recovery-codes">{codes.join("\n")}</pre>
        <label>
          <input
            type="checkbox"
            checked={ack}
            onChange={e => setAck(e.currentTarget.checked)}
          />{" "}
          I saved these recovery codes
        </label>
        <button disabled={!ack} onClick={() => location.assign("/projects")}>
          Finish setup
        </button>
      </AuthShell>
    );
  return (
    <AuthShell
      title="Secure your account"
      description="Two-factor authentication is required for every ClipForge account."
    >
      {setup && (
        <>
          <img
            src={setup.qrCodeDataUrl}
            alt="Authenticator setup QR code"
            width="220"
            height="220"
          />
          <p>Scan with your authenticator app, or enter:</p>
          <code>{setup.manualKey}</code>
          <form onSubmit={submit}>
            <label>
              Six-digit code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={e =>
                  setCode(e.currentTarget.value.replace(/\D/g, ""))
                }
              />
            </label>
            <button>Verify authenticator</button>
          </form>
        </>
      )}
      {error && <Alert>{error}</Alert>}
    </AuthShell>
  );
}
