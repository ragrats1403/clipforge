import type { ReactNode } from "react";
import { Icon } from "./icons";
export function AuthShell({
  eyebrow = "Creator workspace",
  title,
  description,
  children
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-layout">
      <section className="auth-brand">
        <div className="brand brand-large">
          <span className="brand-mark">
            <Icon name="sparkles" />
          </span>
          <span>
            <strong>ClipForge</strong>
            <small>Creator Studio</small>
          </span>
        </div>
        <div>
          <p className="eyebrow">Create once. Publish everywhere.</p>
          <h2>Turn long-form video into moments worth sharing.</h2>
          <p>
            One focused workspace for finding, refining, and exporting your
            strongest clips.
          </p>
        </div>
      </section>
      <section className="auth-card">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
        {children}
      </section>
    </main>
  );
}
