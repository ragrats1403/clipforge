"use client";
import { FormEvent, useState } from "react";
import { AuthShell } from "../../components/auth-shell";
import { Alert } from "../../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function Verify2fa() {
  const [code, setCode] = useState(""),
    [recovery, setRecovery] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await fetch(`${api}/auth/mfa/verify`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify(recovery ? { recoveryCode: code } : { code })
    });
    if (!r.ok) {
      setError("Verification code is invalid or expired.");
      return;
    }
    location.assign("/projects");
  }
  return (
    <AuthShell
      title="Two-factor verification"
      description="Enter a code from your authenticator app."
    >
      <form onSubmit={submit}>
        <label>
          {recovery ? "Recovery code" : "Six-digit code"}
          <input
            autoFocus
            autoComplete="one-time-code"
            value={code}
            onChange={e => setCode(e.currentTarget.value)}
          />
        </label>
        <button>Verify</button>
      </form>
      <button
        className="link-button"
        onClick={() => {
          setRecovery(v => !v);
          setCode("");
        }}
      >
        {recovery ? "Use authenticator code" : "Use a recovery code"}
      </button>
      {error && <Alert>{error}</Alert>}
    </AuthShell>
  );
}
