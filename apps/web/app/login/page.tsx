"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { AuthShell } from "../components/auth-shell";
import { Alert } from "../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function LoginPage() {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const response = await fetch(`${api}/auth/login`, {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        origin: window.location.origin
      },
      body: JSON.stringify({ email, password })
    });
    if (!response.ok) {
      setError("Invalid email or password.");
      return;
    }
    const body = (await response.json()) as { next: string };
    window.location.assign(
      body.next === "VERIFY_EMAIL"
        ? "/verify-email"
        : body.next === "SETUP_MFA"
          ? "/auth/setup-2fa"
          : "/auth/verify-2fa"
    );
  }
  return (
    <AuthShell
      title="Welcome back"
      description="Sign in to continue creating clips."
    >
      <form onSubmit={submit}>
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
            autoComplete="current-password"
            value={password}
            onChange={event => setPassword(event.currentTarget.value)}
          />
        </label>
        <button>Continue</button>
      </form>
      {error && <Alert>{error}</Alert>}
      <div className="auth-links">
        <Link href="/forgot-password">Forgot password?</Link>
        <span>
          New here? <Link href="/register">Create account</Link>
        </span>
      </div>
    </AuthShell>
  );
}
