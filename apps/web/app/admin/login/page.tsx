"use client";
import { FormEvent, useState } from "react";
import { AuthShell } from "../../components/auth-shell";
import { Alert } from "../../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function AdminLogin() {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await fetch(`${api}/admin/login`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify({ email, password })
    });
    if (!r.ok) {
      setError("Invalid administrator credentials.");
      return;
    }
    const b = (await r.json()) as { next: string };
    location.assign(
      b.next === "SETUP_MFA" ? "/auth/setup-2fa" : "/admin/verify-2fa"
    );
  }
  return (
    <AuthShell
      title="Administrator sign in"
      description="Administrator access requires password and authenticator verification."
    >
      <form onSubmit={submit}>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.currentTarget.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={e => setPassword(e.currentTarget.value)}
          />
        </label>
        <button>Continue</button>
      </form>
      {error && <Alert>{error}</Alert>}
    </AuthShell>
  );
}
