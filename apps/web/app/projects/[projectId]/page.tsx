"use client";
import Link from "next/link";
import {
  ChangeEvent,
  DragEvent,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState
} from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  AppShell,
  Alert,
  EmptyState,
  PageHeader,
  Skeleton,
  StatusBadge
} from "../../components/product-ui";
import { Icon } from "../../components/icons";
import { workflowFailureMessage } from "../workflow-failure";
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001",
  dev = process.env.NEXT_PUBLIC_AUTH_MODE === "dev";
type ImportState = {
  id: string;
  status: string;
  downloadedBytes: string;
  expectedBytes?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  videoAssetId?: string | null;
  job?: { id: string } | null;
};
type ProviderResolution = {
  provider: "DIRECT_HTTP" | "YOUTUBE" | "TIKTOK" | "UNKNOWN";
  status:
    | "IMPORTABLE"
    | "METADATA_ONLY"
    | "AUTH_REQUIRED"
    | "ORIGINAL_FILE_REQUIRED"
    | "UNSUPPORTED";
  canonicalUrl: string;
  providerContentId: string | null;
  title: string | null;
  creatorName: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  previewType: "EMBED" | "NONE";
  embedUrl: string | null;
  reasonCode: string | null;
};
type Run = {
  id: string;
  status: string;
  currentStage: string;
  progress: number;
  failureCode?: string | null;
  failureMessage?: string | null;
  transcriptSummary?: {
    provider: string;
    model: string;
    wordCount: number;
    durationMs: string;
  } | null;
  clips: Array<{ id: string; status: string; finalRank: number }>;
};
type Project = {
  id: string;
  title: string;
  status: string;
  mediaDeletionStartedAt?: string | null;
  sourceVideoAssetId?: string | null;
  workflowRuns: Run[];
  mediaImports?: ImportState[];
};
type WorkflowClip = {
  id: string;
  status: string;
  finalRank: number;
  clip?: { actualDurationMs: number } | null;
  selection?: { text: string } | null;
  enhancedComposition?: {
    status: string;
    video?: { durationMs: number; fileSizeBytes: string } | null;
  } | null;
};
const stages: Array<[string, string]> = [
  ["MEDIA_INGESTION", "Uploaded"],
  ["TRANSCRIPTION", "Transcribing"],
  ["CANDIDATE_GENERATION", "Finding moments"],
  ["SEMANTIC_RANKING", "Ranking highlights"],
  ["FINAL_CLIP_SELECTION", "Refining clips"],
  ["FINAL_CLIP_RENDERING", "Rendering clean clips"],
  ["PER_CLIP_FAN_OUT", "Adding captions & reframing"],
  ["ENHANCED_COMPOSITION", "Finalizing videos"]
];
export default function ProjectPage() {
  const projectId = String(useParams().projectId),
    query = useSearchParams(),
    user = query.get("user") ?? "dev-user-a",
    workspace = query.get("workspace") ?? "";
  const headers = useMemo(
    () => ({
      "content-type": "application/json",
      "x-workspace-id": workspace,
      ...(dev ? { "x-dev-user-id": user } : {})
    }),
    [user, workspace]
  );
  const [project, setProject] = useState<Project | null>(null),
    [run, setRun] = useState<Run | null>(null),
    [clips, setClips] = useState<WorkflowClip[]>([]),
    [assetStatus, setAssetStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState(""),
    [hydrated, setHydrated] = useState(false),
    [dragging, setDragging] = useState(false),
    [sourceMode, setSourceMode] = useState<"upload" | "link">("upload"),
    [importUrl, setImportUrl] = useState(""),
    [resolution, setResolution] = useState<ProviderResolution | null>(null);
  const request = useCallback(
    async (path: string, method = "GET", body?: unknown) => {
      const response = await fetch(`${api}${path}`, {
        method,
        headers,
        credentials: "include",
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      if (response.status === 401 && !dev) {
        location.assign("/login");
        throw new Error("Authentication required");
      }
      if (!response.ok) {
        const value = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        throw new Error(
          value?.message ?? `${method} ${path} failed (${response.status})`
        );
      }
      return response.json() as Promise<unknown>;
    },
    [headers]
  );
  const refresh = useCallback(async () => {
    if (!workspace) return;
    const value = (await request(`/projects/${projectId}`)) as Project;
    setProject(value);
    const current = value.workflowRuns[0] ?? null;
    setRun(current);
    if (value.sourceVideoAssetId) {
      const asset = (await request(`/media/${value.sourceVideoAssetId}`)) as {
        status: string;
      };
      setAssetStatus(asset.status);
    }
    if (current)
      setClips(
        (await request(
          `/projects/${projectId}/workflow-runs/${current.id}/clips`
        )) as WorkflowClip[]
      );
  }, [projectId, request, workspace]);
  useEffect(() => {
    setHydrated(true);
    void refresh().catch(value =>
      setError(
        value instanceof Error ? value.message : "Unable to load project"
      )
    );
  }, [refresh]);
  useEffect(() => {
    if (
      !project?.sourceVideoAssetId ||
      assetStatus === "READY" ||
      ["FAILED", "REJECTED", "DELETED"].includes(assetStatus)
    )
      return;
    const timer = setInterval(
      () => void refresh().catch(() => undefined),
      1000
    );
    return () => clearInterval(timer);
  }, [assetStatus, project?.sourceVideoAssetId, refresh]);
  useEffect(() => {
    if (!run || ["COMPLETED", "FAILED", "CANCELLED"].includes(run.status))
      return;
    const timer = setInterval(
      () => void refresh().catch(() => undefined),
      1000
    );
    return () => clearInterval(timer);
  }, [refresh, run]);
  const currentImport = project?.mediaImports?.[0],
    importActive = Boolean(
      currentImport &&
      !["READY", "FAILED", "CANCELLED"].includes(currentImport.status)
    );
  useEffect(() => {
    if (!importActive) return;
    const timer = setInterval(
      () => void refresh().catch(() => undefined),
      1000
    );
    return () => clearInterval(timer);
  }, [importActive, refresh]);
  async function uploadFile(file?: File) {
    if (!file || project?.mediaDeletionStartedAt) return;
    setBusy(true);
    setError("");
    try {
      const session = (await request("/media/uploads", "POST", {
        fileName: file.name,
        contentType: file.type || "video/mp4",
        sizeBytes: file.size
      })) as {
        assetId: string;
        uploadUrl: string;
        requiredHeaders: Record<string, string>;
      };
      const sent = await fetch(session.uploadUrl, {
        method: "PUT",
        headers: session.requiredHeaders,
        body: file
      });
      if (!sent.ok) throw new Error(`Upload failed (${sent.status})`);
      await request(`/media/${session.assetId}/finalize`, "POST");
      await request(`/projects/${projectId}/source`, "POST", {
        videoAssetId: session.assetId
      });
      await refresh();
    } catch (value) {
      setError(value instanceof Error ? value.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }
  function upload(event: ChangeEvent<HTMLInputElement>) {
    void uploadFile(event.currentTarget.files?.[0]);
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void uploadFile(event.dataTransfer.files[0]);
  }
  async function resolveUrl(event: FormEvent) {
    event.preventDefault();
    if (project?.mediaDeletionStartedAt) return;
    setError("");
    let parsed: URL;
    try {
      parsed = new URL(importUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
    } catch {
      setError("Enter a valid HTTP or HTTPS video URL.");
      return;
    }
    setBusy(true);
    try {
      setResolution(
        (await request(`/projects/${projectId}/media/resolve-url`, "POST", {
          url: importUrl
        })) as ProviderResolution
      );
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Unable to import this link"
      );
    } finally {
      setBusy(false);
    }
  }
  async function importResolvedUrl() {
    if (
      resolution?.provider !== "DIRECT_HTTP" ||
      resolution.status !== "IMPORTABLE"
    )
      return;
    setBusy(true);
    setError("");
    try {
      await request(`/projects/${projectId}/media/import-url`, "POST", {
        url: resolution.canonicalUrl
      });
      await refresh();
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Unable to import this link"
      );
    } finally {
      setBusy(false);
    }
  }
  async function processVideo() {
    if (project?.mediaDeletionStartedAt) return;
    setBusy(true);
    setError("");
    try {
      const value = (await request(
        `/projects/${projectId}/workflow-runs`,
        "POST",
        {
          targetOutputProfile: "ENHANCED",
          presentationProfile: "BOLD_HIGHLIGHT"
        }
      )) as Run;
      setRun(value);
      await refresh();
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Unable to process video"
      );
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (!run) return;
    setBusy(true);
    setError("");
    try {
      setRun(
        (await request(
          `/projects/${projectId}/workflow-runs/${run.id}/cancel`,
          "POST"
        )) as Run
      );
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Unable to cancel processing"
      );
    } finally {
      setBusy(false);
    }
  }
  async function retry() {
    if (!run) return;
    setBusy(true);
    setError("");
    try {
      setRun(
        (await request(
          `/projects/${projectId}/workflow-runs/${run.id}/retry`,
          "POST"
        )) as Run
      );
      await refresh();
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Unable to retry processing"
      );
    } finally {
      setBusy(false);
    }
  }
  async function removeProject() {
    if (!project || busy) return;
    const accepted = window.confirm(
      `Remove “${project.title}” from your project list and permanently delete its uploaded video, generated clips, captions, and other linked media? This cannot be undone. Archived processing history is retained. Active processing must finish first.`
    );
    if (!accepted) return;
    setBusy(true);
    setError("");
    try {
      await request(`/projects/${projectId}`, "DELETE");
      location.assign(`/projects?${suffix}`);
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Unable to remove project"
      );
      await refresh().catch(() => undefined);
      setBusy(false);
    }
  }
  async function grant(clip: WorkflowClip, download: boolean) {
    if (!run) return;
    const value = (await request(
      `/projects/${projectId}/workflow-runs/${run.id}/clips/${clip.id}/download`
    )) as { url: string };
    if (download) {
      const a = document.createElement("a");
      a.href = value.url;
      a.download = `clip-${clip.finalRank}.mp4`;
      document.body.append(a);
      a.click();
      a.remove();
    } else setPreview(value.url);
  }
  const canProcess = Boolean(project?.sourceVideoAssetId) && !run && !project?.mediaDeletionStartedAt,
    stageIndex = Math.max(
      0,
      stages.findIndex(([id]) => run?.currentStage.includes(id))
    ),
    suffix = `workspace=${encodeURIComponent(workspace)}${dev ? `&user=${encodeURIComponent(user)}` : ""}`;
  return (
    <AppShell workspace={workspace} user={user} dev={dev}>
      <main className="workspace-main">
        <div className="breadcrumbs">
          <Link href={`/projects?${suffix}`}>Projects</Link>
          <Icon name="chevron" />
          <span>{project?.title ?? "Project"}</span>
        </div>
        {project ? (
          <PageHeader
            eyebrow="Video project"
            title={project.title}
            description="Upload once, follow the real processing pipeline, then review and refine every generated clip."
            status={run?.status ?? project.status}
            actions={
              <>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void removeProject()}
                >
                  {project.mediaDeletionStartedAt
                    ? "Retry media deletion"
                    : "Delete project & media"}
                </button>
                <button
                  className="secondary icon-button"
                  aria-label="Refresh project"
                  onClick={() => void refresh()}
                >
                  <Icon name="refresh" />
                </button>
                <button
                  disabled={!canProcess || busy}
                  onClick={() => void processVideo()}
                >
                  <Icon name="sparkles" />
                  Process Video
                </button>
              </>
            }
          />
        ) : (
          <div className="panel">
            <Skeleton />
          </div>
        )}
        {project?.mediaDeletionStartedAt && (
          <Alert>
            Media deletion is in progress. Processing and new source uploads are disabled until it finishes.
            Use “Retry media deletion” if cleanup was interrupted.
          </Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="content-grid">
          <div className="stack">
            <section className="panel" aria-labelledby="source">
              <div className="section-head">
                <div>
                  <h2 id="source">Source video</h2>
                  <p>The original media for this project</p>
                </div>
                {project?.sourceVideoAssetId && (
                  <StatusBadge status={assetStatus || "LOADING"} />
                )}
              </div>
              {project?.sourceVideoAssetId ? (
                <div className="source-ready">
                  <div className="source-thumb">
                    <Icon name="video" />
                  </div>
                  <div>
                    <h3>Source uploaded</h3>
                    <p className="muted">
                      Private media · inspected by the durable ingestion
                      pipeline
                    </p>
                    <p>
                      Source status: <strong>{assetStatus || "LOADING"}</strong>
                    </p>
                  </div>
                </div>
              ) : (
                <div className="source-selector">
                  <div
                    className="source-tabs"
                    role="tablist"
                    aria-label="Source method"
                  >
                    <button
                      role="tab"
                      aria-selected={sourceMode === "upload"}
                      className={
                        sourceMode === "upload"
                          ? "active secondary"
                          : "secondary"
                      }
                      onClick={() => setSourceMode("upload")}
                    >
                      Upload file
                    </button>
                    <button
                      role="tab"
                      aria-selected={sourceMode === "link"}
                      className={
                        sourceMode === "link" ? "active secondary" : "secondary"
                      }
                      onClick={() => setSourceMode("link")}
                    >
                      Paste link
                    </button>
                  </div>
                  {sourceMode === "upload" ? (
                    <label
                      className={`dropzone ${dragging ? "dragging" : ""}`}
                      onDragOver={event => {
                        event.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={drop}
                    >
                      <input
                        aria-label="Upload source video"
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm"
                      disabled={!hydrated || busy || Boolean(project?.mediaDeletionStartedAt)}
                        onChange={upload}
                      />
                      <span className="dropzone-content">
                        <span className="empty-icon">
                          <Icon name="upload" />
                        </span>
                        <h3>
                          {busy
                            ? "Uploading video…"
                            : "Upload your source video"}
                        </h3>
                        <p>Drag and drop, or click to browse</p>
                        <p className="usage-note">
                          MP4, MOV or WebM · workspace and deployment size
                          limits apply
                        </p>
                        <span className="button secondary">Browse files</span>
                      </span>
                    </label>
                  ) : (
                    <form className="link-import" onSubmit={resolveUrl}>
                      <label htmlFor="source-url">
                        <strong>Import from link</strong>
                      </label>
                      <p className="muted">
                        Paste a direct video link from a source you&apos;re
                        authorized to use.
                      </p>
                      <div className="link-import-row">
                        <input
                          id="source-url"
                          type="url"
                          inputMode="url"
                          placeholder="https://example.com/video.mp4"
                          value={importUrl}
                          onChange={event => {
                            setImportUrl(event.target.value);
                            setResolution(null);
                          }}
                          disabled={busy || importActive || Boolean(project?.mediaDeletionStartedAt)}
                          aria-describedby="source-url-help"
                        />
                        <button
                          type="submit"
                          disabled={busy || importActive || Boolean(project?.mediaDeletionStartedAt) || !importUrl.trim()}
                        >
                          {busy ? "Checking link…" : "Check link"}
                        </button>
                      </div>
                      <span id="source-url-help" className="muted">
                        Direct video files can be imported. YouTube and TikTok
                        links are identified for a safe preview or original-file
                        upload.
                      </span>
                      {resolution && (
                        <article
                          className="provider-card"
                          aria-live="polite"
                          tabIndex={-1}
                        >
                          {resolution.thumbnailUrl && (
                            <img src={resolution.thumbnailUrl} alt="" />
                          )}
                          <div className="provider-card-body">
                            <p className="eyebrow">
                              {providerLabel(resolution.provider)}
                            </p>
                            <h3>
                              {resolution.title ??
                                providerTitle(resolution.provider)}
                            </h3>
                            {resolution.creatorName && (
                              <p className="muted">{resolution.creatorName}</p>
                            )}
                            {resolution.provider === "DIRECT_HTTP" ? (
                              <p>
                                Direct video detected. It will use the secure
                                streaming importer.
                              </p>
                            ) : resolution.provider === "YOUTUBE" ? (
                              <p>
                                This YouTube-hosted video can&apos;t be imported
                                directly. Upload the original source file to
                                create clips.
                              </p>
                            ) : resolution.provider === "TIKTOK" ? (
                              <p>
                                TikTok page media is not downloaded. Upload the
                                original file
                                {resolution.status === "AUTH_REQUIRED"
                                  ? " or connect an approved TikTok integration later"
                                  : ""}
                                .
                              </p>
                            ) : (
                              <p>This link type is not supported.</p>
                            )}
                            <div className="provider-actions">
                              {resolution.provider === "DIRECT_HTTP" &&
                                resolution.status === "IMPORTABLE" && (
                                  <button
                                    type="button"
                                    onClick={() => void importResolvedUrl()}
                                  >
                                    Import video
                                  </button>
                                )}
                              {resolution.embedUrl && (
                                <a
                                  className="button secondary"
                                  href={resolution.embedUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Preview
                                </a>
                              )}
                              {["YOUTUBE", "TIKTOK"].includes(
                                resolution.provider
                              ) && (
                                <button
                                  type="button"
                                  className="secondary"
                                  onClick={() => setSourceMode("upload")}
                                >
                                  Upload original
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      )}
                      {currentImport && (
                        <div className="import-progress" aria-live="polite">
                          <StatusBadge status={currentImport.status} />
                          <p>{importStage(currentImport.status)}</p>
                          {currentImport.expectedBytes &&
                            Number(currentImport.expectedBytes) > 0 && (
                              <div
                                className="progress-track"
                                aria-label="Import download progress"
                              >
                                <span
                                  style={{
                                    width: `${Math.min(100, (Number(currentImport.downloadedBytes) / Number(currentImport.expectedBytes)) * 100)}%`
                                  }}
                                />
                              </div>
                            )}
                          {currentImport.failureCode && (
                            <Alert>
                              {importError(currentImport.failureCode)}
                            </Alert>
                          )}
                        </div>
                      )}
                    </form>
                  )}
                </div>
              )}
            </section>
            <section aria-labelledby="generated-clips">
              <div className="section-head">
                <div>
                  <h2 id="generated-clips">Generated clips</h2>
                  <p>Final enhanced videos, ready to preview or refine</p>
                </div>
                {clips.length > 0 && (
                  <span className="status">
                    {clips.length} clip{clips.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              {clips.length === 0 ? (
                <div className="panel">
                  <EmptyState
                    icon="video"
                    title="No processed clips yet."
                    body={
                      run
                        ? "Your clips will appear here as the workflow completes."
                        : "Generate clips from your uploaded source to start reviewing."
                    }
                  />
                </div>
              ) : (
                <div className="clip-grid">
                  {clips.map(clip => (
                    <article className="card clip-card" key={clip.id}>
                      <div className="clip-media">
                        <Icon
                          name={clip.status === "READY" ? "play" : "clock"}
                        />
                        {clip.clip && (
                          <span className="clip-duration">
                            {(clip.clip.actualDurationMs / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                      <div className="clip-body">
                        <div className="section-head">
                          <h3>Clip #{clip.finalRank}</h3>
                          <StatusBadge status={clip.status} />
                        </div>
                        {clip.selection?.text && (
                          <p className="clip-copy">{clip.selection.text}</p>
                        )}
                        {clip.status === "READY" && (
                          <div className="clip-actions">
                            <button
                              className="secondary"
                              aria-label={`Preview clip ${clip.finalRank}`}
                              onClick={() => void grant(clip, false)}
                            >
                              <Icon name="play" />
                              Preview
                            </button>
                            <button
                              className="secondary"
                              aria-label={`Download clip ${clip.finalRank}`}
                              onClick={() => void grant(clip, true)}
                            >
                              <Icon name="download" />
                              Download
                            </button>
                            <Link
                              className="button"
                              href={`/projects/${projectId}/clips/${clip.id}/edit?${suffix}`}
                            >
                              <Icon name="edit" />
                              Edit
                            </Link>
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
          <aside className="stack">
            <section className="panel" aria-labelledby="processing">
              <div className="section-head">
                <div>
                  <h2 id="processing">Processing pipeline</h2>
                  <p>Live, durable workflow status</p>
                </div>
                {run && <StatusBadge status={run.status} />}
              </div>
              {run ? (
                <>
                  <p aria-live="polite">
                    Workflow: <strong>{run.status}</strong> ·{" "}
                    {run.status === "COMPLETED"
                      ? "Ready to review"
                      : (stages[stageIndex]?.[1] ?? "Preparing video")}{" "}
                    · {run.progress}%
                  </p>
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={run.progress}
                    aria-label="Workflow progress"
                  >
                    <span style={{ width: `${run.progress}%` }} />
                  </div>
                  <div className="pipeline">
                    {stages.map(([id, label], index) => {
                      const complete =
                          run.status === "COMPLETED" || index < stageIndex,
                        active =
                          run.status !== "COMPLETED" && index === stageIndex;
                      return (
                        <div
                          className={`pipeline-step ${complete ? "done" : ""} ${active ? "active" : ""}`}
                          key={id}
                        >
                          <span className="step-icon">
                            <Icon
                              name={
                                complete
                                  ? "check"
                                  : active
                                    ? "clock"
                                    : "chevron"
                              }
                            />
                          </span>
                          <span>{label}</span>
                        </div>
                      );
                    })}
                  </div>
                  {["COMPLETED", "FAILED", "CANCELLED"].includes(run.status) && (
                    <div className="actions">
                      <button
                        className="danger"
                        disabled={busy}
                        onClick={() => void removeProject()}
                      >
                        Delete project &amp; media
                      </button>
                    </div>
                  )}
                  {run.failureCode && <Alert>{workflowFailureMessage(run)}</Alert>}
                  <div className="actions">
                    {["QUEUED", "RUNNING", "WAITING"].includes(run.status) && (
                      <button className="danger" onClick={() => void cancel()}>
                        Cancel processing
                      </button>
                    )}
                    {run.status === "FAILED" && (
                      <button disabled={busy} onClick={() => void retry()}>
                        Retry processing
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon="sparkles"
                  title="Ready when you are"
                  body={
                    project?.sourceVideoAssetId
                      ? "Your source is ready. Generate clips to start the automatic workflow."
                      : "Upload a source video to unlock processing."
                  }
                  action={
                    <button
                      disabled={!canProcess || busy}
                      onClick={() => void processVideo()}
                    >
                      Generate clips
                    </button>
                  }
                />
              )}
            </section>
            {clips.some(c => c.status === "READY") && (
              <nav className="panel" aria-label="Clip editors">
                <div className="section-head">
                  <h2>Edit clips</h2>
                </div>
                {clips
                  .filter(c => c.status === "READY")
                  .map(c => (
                    <Link
                      key={c.id}
                      href={`/projects/${projectId}/clips/${c.id}/edit?${suffix}`}
                      className="button secondary"
                      style={{ marginRight: 8, marginBottom: 8 }}
                    >
                      <Icon name="edit" />
                      Clip #{c.finalRank}
                    </Link>
                  ))}
              </nav>
            )}
          </aside>
        </div>
        {preview && (
          <div
            className="preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Clip preview"
          >
            <div className="preview-frame">
              <button
                className="icon-button preview-close"
                aria-label="Close preview"
                onClick={() => setPreview("")}
              >
                <Icon name="close" />
              </button>
              <video
                aria-label="Final enhanced clip preview"
                controls
                autoPlay
                src={preview}
              />
            </div>
          </div>
        )}
      </main>
    </AppShell>
  );
}
function importStage(status: string) {
  return (
    (
      {
        PENDING: "Checking link",
        VALIDATING: "Checking link",
        DOWNLOADING: "Downloading video",
        INSPECTING: "Inspecting media",
        STORING: "Preparing source",
        READY: "Ready",
        FAILED: "Import failed",
        CANCELLED: "Import cancelled"
      } as Record<string, string>
    )[status] ?? "Preparing import"
  );
}
function importError(code: string) {
  return (
    (
      {
        INVALID_URL: "Enter a valid video URL.",
        UNSUPPORTED_SCHEME: "Only HTTP and HTTPS links are supported.",
        BLOCKED_NETWORK_TARGET: "This address can't be imported.",
        DNS_RESOLUTION_FAILED: "The source address could not be resolved.",
        TOO_MANY_REDIRECTS: "The source redirected too many times.",
        REDIRECT_BLOCKED:
          "The source redirected to an address that cannot be imported.",
        REMOTE_NOT_FOUND: "The video could not be found.",
        REMOTE_ACCESS_DENIED:
          "The source does not allow ClipForge to access this video.",
        REMOTE_RATE_LIMITED:
          "The source is temporarily rate limited. Try again later.",
        REMOTE_TIMEOUT: "The source took too long to respond.",
        SOURCE_TOO_LARGE: "This video exceeds the allowed import size.",
        UNSUPPORTED_CONTENT: "The link did not return a supported video.",
        MEDIA_INSPECTION_FAILED: "The downloaded media could not be inspected.",
        STORAGE_FAILED: "The video could not be stored.",
        QUOTA_EXCEEDED: "Your workspace does not have enough storage quota.",
        IMPORT_CANCELLED: "The import was cancelled.",
        UNSUPPORTED_URL_PROVIDER: "This type of link isn't supported yet."
      } as Record<string, string>
    )[code] ?? "The video could not be imported."
  );
}
function providerLabel(provider: ProviderResolution["provider"]) {
  return {
    DIRECT_HTTP: "Direct media",
    YOUTUBE: "YouTube",
    TIKTOK: "TikTok",
    UNKNOWN: "Unsupported link"
  }[provider];
}
function providerTitle(provider: ProviderResolution["provider"]) {
  return {
    DIRECT_HTTP: "Direct video detected",
    YOUTUBE: "YouTube link detected",
    TIKTOK: "TikTok link detected",
    UNKNOWN: "Unsupported webpage"
  }[provider];
}
