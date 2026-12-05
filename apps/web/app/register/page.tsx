"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { AuthShell } from "../components/auth-shell";
import { Alert } from "../components/product-ui";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export default function RegisterPage() {
  const [displayName, setDisplayName] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const response = await fetch(`${api}/auth/register`, {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        origin: window.location.origin
      },
      body: JSON.stringify({ displayName, email, password })
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        message?: string;
      } | null;
      setError(body?.message ?? "Registration failed.");
      return;
    }
    window.location.assign("/verify-email");
  }
  return (
    <AuthShell
      title="Create your workspace"
      description="Start turning long-form videos into polished clips."
    >
      <form onSubmit={submit}>
        <label>
          Display name
          <input
            aria-label="Display name"
            autoComplete="name"
            value={displayName}
            onChange={event => setDisplayName(event.currentTarget.value)}
          />
        </label>
        <label>
          Email
          <input
            aria-label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={event => setEmail(event.currentTarget.value)}
          />
        </label>
        <label>
          Password
          <input
            aria-label="Password"
            type="password"
            minLength={10}
            maxLength={256}
            autoComplete="new-password"
            value={password}
            onChange={event => setPassword(event.currentTarget.value)}
          />
          <span className="field-hint">Use at least 10 characters.</span>
        </label>
        <button>Create account</button>
      </form>
      {error && <Alert>{error}</Alert>}
      <p className="muted">
        Already registered? <Link href="/login">Sign in</Link>.
      </p>
    </AuthShell>
  );
}
