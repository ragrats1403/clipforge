"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  AppShell,
  Alert,
  EmptyState,
  PageHeader,
  StatusBadge
} from "../../../../../components/product-ui";
import { Icon } from "../../../../../components/icons";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  dev = process.env.NEXT_PUBLIC_AUTH_MODE === "dev";
type Cue = {
  id: string;
  sequence: number;
  startMs: number;
  endMs: number;
  text: string;
};
type Revision = {
  id: string;
  revisionNumber: number;
  trimStartMs: number;
  trimEndMs: number;
  captionsEnabled: boolean;
  captionPresentationProfile: string;
  cropMode: string;
  manualCenterX?: number | null;
  manualCenterY?: number | null;
  captionOverrides?: Array<{ captionCueId: string; replacementText: string }>;
  createdAt: string;
  render?: {
    status: string;
    job?: { id: string; progress: number } | null;
  } | null;
};
type WorkflowClip = {
  id: string;
  captionSetId?: string | null;
  clip?: { id: string; clipRenderSetId: string; actualDurationMs: number };
};

export default function ClipEditor() {
  const params = useParams(),
    query = useSearchParams(),
    projectId = String(params.projectId),
    clipId = String(params.clipId),
    workspace = query.get("workspace") ?? "",
    user = query.get("user") ?? "dev-user-a";
  const headers = useMemo(
    () => ({
      "content-type": "application/json",
      "x-workspace-id": workspace,
      ...(dev ? { "x-dev-user-id": user } : {})
    }),
    [workspace, user]
  );
  const [duration, setDuration] = useState(0),
    [start, setStart] = useState(0),
    [end, setEnd] = useState(0),
    [captions, setCaptions] = useState(true),
    [profile, setProfile] = useState("BOLD_HIGHLIGHT"),
    [crop, setCrop] = useState("AUTO"),
    [x, setX] = useState(0.5),
    [y, setY] = useState(0.5),
    [cues, setCues] = useState<Cue[]>([]),
    [overrides, setOverrides] = useState<Record<string, string>>({}),
    [preview, setPreview] = useState(""),
    [revisions, setRevisions] = useState<Revision[]>([]),
    [error, setError] = useState(""),
    [pending, setPending] = useState(""),
    [saved, setSaved] = useState("");
  const editSignature = JSON.stringify({
    start,
    end,
    captions,
    profile,
    crop,
    x,
    y,
    overrides
  });
  const dirty = !!duration && !!saved && editSignature !== saved;
  useEffect(() => {
    if (duration && !saved) setSaved(editSignature);
  }, [duration, saved, editSignature]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);
  const request = useCallback(
    async (path: string, method = "GET", body?: unknown) => {
      const response = await fetch(`${api}${path}`, {
        method,
        headers,
        credentials: "include",
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      if (!response.ok)
        throw new Error(
          (
            (await response.json().catch(() => null)) as {
              message?: string;
            } | null
          )?.message ?? `Request failed (${response.status})`
        );
      return response.json() as Promise<unknown>;
    },
    [headers]
  );
  const refresh = useCallback(async () => {
    if (!workspace) return;
    const list = (await request(
      `/project-workflow-clips/${clipId}/edit-revisions`
    )) as Revision[];
    setRevisions(list);
    const project = (await request(`/projects/${projectId}`)) as {
        workflowRuns: Array<{ id: string }>;
      },
      run = project.workflowRuns[0];
    if (!run) return;
    const clips = (await request(
        `/projects/${projectId}/workflow-runs/${run.id}/clips`
      )) as WorkflowClip[],
      item = clips.find(value => value.id === clipId);
    if (!item?.clip) return;
    const d = item.clip.actualDurationMs;
    setDuration(d);
    setEnd(current => current || d);
    if (!preview) {
      const grant = (await request(
        `/clip-render-sets/${item.clip.clipRenderSetId}/clips/${item.clip.id}/download`
      )) as { url: string };
      setPreview(grant.url);
    }
    if (!cues.length && item.captionSetId) {
      setCues(
        (await request(`/caption-sets/${item.captionSetId}/cues`)) as Cue[]
      );
    }
  }, [clipId, cues.length, preview, projectId, request, workspace]);
  useEffect(() => {
    void refresh().catch(e =>
      setError(e instanceof Error ? e.message : "Unable to load editor")
    );
  }, [refresh]);
  useEffect(() => {
    if (
      !revisions.some(
        item =>
          item.render &&
          ["BUILDING", "QUEUED", "RUNNING"].includes(item.render.status)
      )
    )
      return;
    const timer = setInterval(
      () => void refresh().catch(() => undefined),
      1500
    );
    return () => clearInterval(timer);
  }, [refresh, revisions]);
  async function save() {
    if (pending) return;
    setPending("save");
    setError("");
    try {
      await request(
        `/project-workflow-clips/${clipId}/edit-revisions`,
        "POST",
        {
          trimStartMs: start,
          trimEndMs: end,
          captionsEnabled: captions,
          captionPresentationProfile: profile,
          cropMode: crop,
          manualCenterX: crop === "MANUAL_STATIC" ? x : null,
          manualCenterY: crop === "MANUAL_STATIC" ? y : null,
          captionOverrides: cues.flatMap(cue =>
            overrides[cue.id] !== undefined && overrides[cue.id] !== cue.text
              ? [{ captionCueId: cue.id, replacementText: overrides[cue.id] }]
              : []
          )
        }
      );
      setSaved(editSignature);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save revision");
    } finally {
      setPending("");
    }
  }
  async function render(id: string) {
    if (pending) return;
    setPending(id);
    setError("");
    try {
      await request(`/clip-edit-revisions/${id}/render`, "POST");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to render revision");
    } finally {
      setPending("");
    }
  }
  async function download(id: string) {
    const value = (await request(`/clip-edit-revisions/${id}/download`)) as {
      url: string;
    };
    const anchor = document.createElement("a");
    anchor.href = value.url;
    anchor.download = "edited-clip.mp4";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }
  function editFrom(item: Revision) {
    setStart(item.trimStartMs);
    setEnd(item.trimEndMs);
    setCaptions(item.captionsEnabled);
    setProfile(item.captionPresentationProfile);
    setCrop(item.cropMode);
    setX(item.manualCenterX ?? 0.5);
    setY(item.manualCenterY ?? 0.5);
    setOverrides(
      Object.fromEntries(
        (item.captionOverrides ?? []).map(value => [
          value.captionCueId,
          value.replacementText
        ])
      )
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const suffix = `workspace=${encodeURIComponent(workspace)}${dev ? `&user=${encodeURIComponent(user)}` : ""}`;
  return (
    <AppShell workspace={workspace} user={user} dev={dev}>
      <main className="editor-main">
        <div className="breadcrumbs">
          <Link href={`/projects/${projectId}?${suffix}`}>Project</Link>
          <Icon name="chevron" />
          <span>Clip editor</span>
        </div>
        <PageHeader
          eyebrow="Non-destructive editor"
          title="Edit clip"
          description="Create immutable variations while the original generated clip stays untouched."
          actions={
            <button
              disabled={!!pending || !duration || start >= end}
              onClick={() => void save()}
            >
              <Icon name="plus" />
              {pending === "save" ? "Saving…" : "Save revision"}
            </button>
          }
        />
        {error && <Alert>{error}</Alert>}
        <p className="usage-note" role="status">
          {pending
            ? "Working…"
            : saved && !dirty
              ? "No unsaved changes. Render a saved revision below to create a downloadable output."
              : "Adjust controls, then save a non-destructive revision. The preview shows the clean source."}
        </p>
        <div className="editor-grid">
          <section
            className="panel editor-preview"
            aria-labelledby="preview-title"
          >
            <div className="section-head" style={{ alignSelf: "stretch" }}>
              <div>
                <h2 id="preview-title">Preview</h2>
                <p>Clean source · final render is authoritative</p>
              </div>
              <span className="status">
                {duration
                  ? `${((end - start) / 1000).toFixed(1)} seconds`
                  : "Loading"}
              </span>
            </div>
            {preview ? (
              <div className="phone-stage">
                <video
                  aria-label="Clean clip edit preview"
                  controls
                  src={preview}
                />
                {crop === "MANUAL_STATIC" && (
                  <div
                    aria-label="Crop preview overlay"
                    className="crop-overlay"
                    style={{
                      top: `${Math.max(0, Math.min(30, y * 100 - 35))}%`,
                      left: `${Math.max(0, Math.min(68, x * 100 - 16))}%`,
                      width: "32%",
                      height: "70%"
                    }}
                  />
                )}
              </div>
            ) : (
              <EmptyState
                icon="video"
                title="Preparing preview"
                body="Your clean clip will appear here shortly."
              />
            )}
          </section>
          <aside className="inspector">
            <section className="panel inspector-section">
              <h2>Trim</h2>
              <div className="two-fields">
                <label>
                  Start (ms)
                  <input
                    aria-label="Trim start"
                    type="number"
                    min={0}
                    max={end - 1}
                    value={start}
                    onChange={e => setStart(Number(e.target.value))}
                  />
                </label>
                <label>
                  End (ms)
                  <input
                    aria-label="Trim end"
                    type="number"
                    min={start + 1}
                    max={duration}
                    value={end}
                    onChange={e => setEnd(Number(e.target.value))}
                  />
                </label>
              </div>
              <div className="progress-track" style={{ marginTop: 14 }}>
                <span
                  style={{
                    width: duration
                      ? `${Math.max(2, ((end - start) / duration) * 100)}%`
                      : "0%"
                  }}
                />
              </div>
              <p className="usage-note">
                {duration
                  ? `${((end - start) / 1000).toFixed(1)}s selected from ${(duration / 1000).toFixed(1)}s`
                  : "Loading duration…"}
              </p>
            </section>
            <section className="panel inspector-section">
              <div className="section-head">
                <h2>Captions</h2>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={captions}
                    onChange={e => setCaptions(e.target.checked)}
                  />
                  Enabled
                </label>
              </div>
              <select
                aria-label="Caption presentation"
                value={profile}
                onChange={e => setProfile(e.target.value)}
              >
                <option value="BOLD_HIGHLIGHT">Bold highlight</option>
                <option value="CLEAN">Clean</option>
              </select>
              {captions && (
                <div
                  className="cue-list"
                  aria-label="Caption cue editor"
                  style={{ marginTop: 12 }}
                >
                  {cues.map(cue => (
                    <label key={cue.id}>
                      <span>
                        {(cue.startMs / 1000).toFixed(2)}–
                        {(cue.endMs / 1000).toFixed(2)}s
                      </span>
                      <textarea
                        aria-label={`Caption cue ${cue.sequence}`}
                        maxLength={500}
                        value={overrides[cue.id] ?? cue.text}
                        onChange={e =>
                          setOverrides(current => ({
                            ...current,
                            [cue.id]: e.target.value
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
              )}
            </section>
            <section className="panel inspector-section">
              <h2>Crop</h2>
              <select
                aria-label="Crop mode"
                value={crop}
                onChange={e => setCrop(e.target.value)}
              >
                <option value="AUTO">Automatic</option>
                <option value="MANUAL_STATIC">Manual static</option>
              </select>
              {crop === "MANUAL_STATIC" && (
                <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
                  <label>
                    Horizontal center
                    <input
                      aria-label="Horizontal center"
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={x}
                      onChange={e => setX(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Vertical center
                    <input
                      aria-label="Vertical center"
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={y}
                      onChange={e => setY(Number(e.target.value))}
                    />
                  </label>
                </div>
              )}
            </section>
          </aside>
        </div>
        <section className="revision-section">
          <div className="section-head">
            <div>
              <h2>Revision history</h2>
              <p>Original and edited renders remain separate.</p>
            </div>
          </div>
          <div className="revision-list">
            <article className="card revision-row">
              <div className="revision-number">O</div>
              <div>
                <h3>Original</h3>
                <p>Automatic enhanced output · unchanged</p>
              </div>
              {preview && (
                <a
                  className="button secondary"
                  href={preview}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Icon name="play" />
                  Preview original
                </a>
              )}
            </article>
            {revisions.map(item => (
              <article className="card revision-row" key={item.id}>
                <div className="revision-number">{item.revisionNumber}</div>
                <div>
                  <div className="title-row">
                    <h3>Revision {item.revisionNumber}</h3>
                    {item.render && <StatusBadge status={item.render.status} />}
                  </div>
                  <p>
                    {item.trimStartMs}–{item.trimEndMs} ms · {item.cropMode} ·{" "}
                    {item.captionPresentationProfile} · captions{" "}
                    {item.captionsEnabled ? "on" : "off"}
                  </p>
                  <p>
                    {new Date(item.createdAt).toLocaleString()}
                    {item.render?.job
                      ? ` · Render: ${item.render.status} · ${item.render.job.progress}%`
                      : item.render
                        ? ` · Render: ${item.render.status}`
                        : ""}
                  </p>
                </div>
                <div className="actions">
                  <button className="secondary" onClick={() => editFrom(item)}>
                    <Icon name="edit" />
                    Edit from revision
                  </button>
                  <button
                    disabled={!!pending}
                    onClick={() => void render(item.id)}
                  >
                    {pending === item.id ? "Starting…" : "Render"}
                  </button>
                  {item.render?.status === "READY" && (
                    <button
                      className="secondary"
                      onClick={() => void download(item.id)}
                    >
                      <Icon name="download" />
                      Download
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </AppShell>
  );
}
