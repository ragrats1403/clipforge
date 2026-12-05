"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import { AuthShell } from "../components/auth-shell";
import { Alert } from "../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function Reset() {
  const initialized = useRef(false);
  const [token, setToken] = useState(""),
    [password, setPassword] = useState(""),
    [message, setMessage] = useState("");
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    setToken(new URLSearchParams(location.search).get("token") ?? "");
    history.replaceState({}, "", location.pathname);
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await fetch(`${api}/auth/password-reset`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify({ token, password })
    });
    if (!r.ok) {
      setMessage("Reset link is invalid or expired.");
      return;
    }
    setToken("");
    setMessage("Password reset. Redirecting to sign in…");
    setTimeout(() => location.assign("/login"), 500);
  }
  return (
    <AuthShell
      title="Choose a new password"
      description="Your new password must be at least 10 characters."
    >
      <form onSubmit={submit}>
        <label>
          New password
          <input
            aria-label="New password"
            type="password"
            minLength={10}
            maxLength={256}
            autoComplete="new-password"
            value={password}
            onChange={e => setPassword(e.currentTarget.value)}
          />
        </label>
        <button disabled={!token}>Reset password</button>
      </form>
      {message && (
        <Alert
          kind={message.startsWith("Password reset") ? "success" : "error"}
        >
          {message}
        </Alert>
      )}
    </AuthShell>
  );
}
