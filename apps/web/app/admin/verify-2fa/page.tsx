"use client";
import { FormEvent, useState } from "react";
import { AuthShell } from "../../components/auth-shell";
import { Alert } from "../../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function AdminVerify() {
  const [code, setCode] = useState(""),
    [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await fetch(`${api}/admin/verify-2fa`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify({ code })
    });
    if (!r.ok) {
      setError("Verification failed.");
      return;
    }
    location.assign("/admin");
  }
  return (
    <AuthShell
      title="Administrator verification"
      description="Enter your authenticator code."
    >
      <form onSubmit={submit}>
        <label>
          Six-digit code
          <input
            autoComplete="one-time-code"
            value={code}
            onChange={e => setCode(e.currentTarget.value)}
          />
        </label>
        <button>Verify</button>
      </form>
      {error && <Alert>{error}</Alert>}
    </AuthShell>
  );
}
