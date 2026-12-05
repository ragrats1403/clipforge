"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { AuthShell } from "../components/auth-shell";
import { Alert } from "../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function Forgot() {
  const [email, setEmail] = useState(""),
    [message, setMessage] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await fetch(`${api}/auth/password-reset/request`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify({ email })
    });
    const b = (await r
      .json()
      .catch(() => ({ message: "Unable to request reset." }))) as {
      message: string;
    };
    setMessage(b.message);
  }
  return (
    <AuthShell
      title="Reset your password"
      description="We’ll send a secure reset link if an account exists."
    >
      <form onSubmit={submit}>
        <label>
          Email
          <input
            aria-label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={e => setEmail(e.currentTarget.value)}
          />
        </label>
        <button>Send reset link</button>
      </form>
      {message && <Alert kind="success">{message}</Alert>}
      <Link href="/login">← Back to sign in</Link>
    </AuthShell>
  );
}
