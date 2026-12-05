"use client";
import { useEffect, useState } from "react";
import { AuthShell } from "../components/auth-shell";
import { Alert } from "../components/product-ui";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function VerifyEmail() {
  const [message, setMessage] = useState("Verify your email to continue.");
  useEffect(() => {
    const token = new URLSearchParams(location.search).get("token");
    if (!token) return;
    history.replaceState({}, "", location.pathname);
    void fetch(`${api}/auth/email-verification/verify`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", origin: location.origin },
      body: JSON.stringify({ token })
    })
      .then(r => {
        if (!r.ok) throw new Error();
        setMessage("Email verified. Redirecting…");
        setTimeout(() => location.assign("/projects"), 500);
      })
      .catch(() => setMessage("Verification link is invalid or expired."));
  }, []);
  async function resend() {
    const r = await fetch(`${api}/auth/email-verification/resend`, {
      method: "POST",
      credentials: "include",
      headers: { origin: location.origin }
    });
    setMessage(
      r.ok
        ? "Verification email queued."
        : "Unable to resend verification email."
    );
  }
  return (
    <AuthShell
      eyebrow="Account security"
      title="Verify your email"
      description="Confirm your email address before entering the creator workspace."
    >
      <Alert
        kind={
          message.includes("invalid") || message.includes("Unable")
            ? "error"
            : "info"
        }
      >
        {message}
      </Alert>
      <div className="auth-actions">
        <button onClick={() => void resend()}>Resend verification email</button>
        <button
          className="secondary"
          onClick={() =>
            void fetch(`${api}/auth/logout`, {
              method: "POST",
              credentials: "include",
              headers: { origin: location.origin }
            }).then(() => location.assign("/login"))
          }
        >
          Sign out
        </button>
      </div>
    </AuthShell>
  );
}
