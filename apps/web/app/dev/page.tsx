"use client";
import { FormEvent, useEffect, useRef, useState } from "react";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
export default function Page() {
  const developmentConsoleEnabled = process.env.NEXT_PUBLIC_AUTH_MODE === "dev";
  useEffect(() => {
    if (!developmentConsoleEnabled) window.location.replace("/projects");
  }, [developmentConsoleEnabled]);
  const [user, setUser] = useState("dev-user-a");
  const [workspace, setWorkspace] = useState("");
  const [jobId, setJobId] = useState("");
  const [result, setResult] = useState<unknown>(null);
  const [file, setFile] = useState<File | null>(null);
  const [assetId, setAssetId] = useState("");
  const [preview, setPreview] = useState("");
  const [thumbnail, setThumbnail] = useState("");
  const [transcriptId, setTranscriptId] = useState("");
  const [candidateSetId, setCandidateSetId] = useState("");
  const [candidates, setCandidates] = useState<
    Array<{
      id: string;
      rank: number;
      startMs: number;
      endMs: number;
      durationMs: number;
      text: string;
      candidateScore: number;
      boundaryScore: number;
      contextScore: number;
      speechDensityScore: number;
    }>
  >([]);
  const [rankingSetId, setRankingSetId] = useState("");
  const [ranked, setRanked] = useState<
    Array<{
      semanticRank: number;
      semanticScore: number;
      hookScore: number;
      standaloneScore: number;
      coherenceScore: number;
      payoffScore: number;
      interestScore: number;
      emotionalIntensityScore: number;
      reason: string;
      clipCandidate: {
        rank: number;
        startMs: number;
        endMs: number;
        durationMs: number;
        text: string;
        candidateScore: number;
      };
    }>
  >([]);
  const [selectionSetId, setSelectionSetId] = useState("");
  const [finalClips, setFinalClips] = useState<
    Array<{
      id: string;
      finalRank: number;
      originalStartMs: number;
      originalEndMs: number;
      finalStartMs: number;
      finalEndMs: number;
      durationMs: number;
      text: string;
      selectedRangeOptionId: string;
      boundaryAdjustmentReason: string;
      semanticScore: { semanticScore: number };
      clipCandidate: { candidateScore: number };
    }>
  >([]);
  const [renderSetId, setRenderSetId] = useState("");
  const [renderedClips, setRenderedClips] = useState<
    Array<{
      id: string;
      finalRank: number;
      requestedStartMs: number;
      requestedEndMs: number;
      requestedDurationMs: number;
      actualDurationMs: number;
      width: number;
      height: number;
      fileSizeBytes: string;
    }>
  >([]);
  const [captions, setCaptions] = useState<
    Record<
      string,
      {
        id: string;
        status: string;
        language: string;
        cueCount: number;
        timelineDurationMs: number;
        groupingVersion: string;
      }
    >
  >({});
  const [reframes, setReframes] = useState<
    Record<
      string,
      {
        id: string;
        status: string;
        sourceWidth: number;
        sourceHeight: number;
        keyframeCount: number;
      }
    >
  >({});
  const [compositions, setCompositions] = useState<
    Record<
      string,
      {
        id: string;
        status: string;
        outputWidth: number;
        outputHeight: number;
        video?: { durationMs: number; fileSizeBytes: string } | null;
        job?: { id: string };
      }
    >
  >({});
  const [enhanced, setEnhanced] = useState<
    Record<
      string,
      {
        id: string;
        status: string;
        presentationProfile: string;
        highlightableWordCount: number;
        fallbackCueCount: number;
        video?: { durationMs: number; fileSizeBytes: string } | null;
        job?: { id: string };
      }
    >
  >({});
  const [presentationProfile, setPresentationProfile] = useState<
    "CLEAN" | "BOLD_HIGHLIGHT"
  >("BOLD_HIGHLIGHT");
  const [projectTitle, setProjectTitle] = useState("My video project");
  const [projectId, setProjectId] = useState("");
  const [workflowRunId, setWorkflowRunId] = useState("");
  const [workflow, setWorkflow] = useState<{
    status: string;
    currentStage: string;
    progress: number;
    failureCode?: string | null;
    clips: Array<{ id: string; status: string; finalRank: number }>;
  } | null>(null);
  const [reframeKeys, setReframeKeys] = useState<
    Array<{
      timestampMs: number;
      cropX: number;
      cropY: number;
      cropWidth: number;
      cropHeight: number;
      focusX: number;
      focusY: number;
      confidence: number | null;
      strategy: string;
      sceneCut: boolean;
    }>
  >([]);
  const [videoTime, setVideoTime] = useState(0);
  const player = useRef<HTMLVideoElement>(null);
  const headers = {
    "content-type": "application/json",
    "x-dev-user-id": user,
    "x-workspace-id": workspace
  };
  async function request(path: string, method = "GET", body?: unknown) {
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await fetch(`${api}${path}`, init);
    const value: unknown = await response.json();
    setResult(value);
    return value;
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    const value = (await request("/jobs/synthetic", "POST", {
      message: "hello",
      repeat: 3
    })) as { id?: string };
    if (value.id) setJobId(value.id);
  }
  async function uploadMedia(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    const session = (await request("/media/uploads", "POST", {
      fileName: file.name,
      contentType: file.type || "video/mp4",
      sizeBytes: file.size
    })) as {
      assetId: string;
      uploadUrl: string;
      requiredHeaders: Record<string, string>;
    };
    const uploaded = await fetch(session.uploadUrl, {
      method: "PUT",
      headers: session.requiredHeaders,
      body: file
    });
    if (!uploaded.ok) throw new Error("Object upload failed");
    setAssetId(session.assetId);
    setResult(await request(`/media/${session.assetId}/finalize`, "POST"));
  }
  async function refreshMedia() {
    const asset = (await request(`/media/${assetId}`)) as {
      artifacts?: Array<{ id: string; type: string }>;
    };
    setPreview("");
    setThumbnail("");
    for (const artifact of asset.artifacts ?? []) {
      const grant = (await request(
        `/media/${assetId}/artifacts/${artifact.id}/download-url`
      )) as { url: string };
      if (artifact.type === "MEDIA_PROXY") setPreview(grant.url);
      if (artifact.type === "MEDIA_THUMBNAIL") setThumbnail(grant.url);
    }
  }
  async function transcribe() {
    const value = (await request(
      `/media/${assetId}/transcriptions`,
      "POST"
    )) as { id: string };
    setTranscriptId(value.id);
  }
  async function refreshTranscript() {
    const transcript = await request(`/transcripts/${transcriptId}`);
    const segments = await request(
      `/transcripts/${transcriptId}/segments?after=-1&limit=100`
    );
    const words = await request(
      `/transcripts/${transcriptId}/words?after=-1&limit=100`
    );
    setResult({ transcript, segments, words });
  }
  async function generateCandidates() {
    const value = (await request(
      `/transcripts/${transcriptId}/candidate-sets`,
      "POST"
    )) as { id: string };
    setCandidateSetId(value.id);
  }
  async function refreshCandidates() {
    const candidateSet = await request(`/candidate-sets/${candidateSetId}`),
      items = (await request(
        `/candidate-sets/${candidateSetId}/candidates?after=0&limit=50`
      )) as typeof candidates;
    setCandidates(items);
    setResult({ candidateSet, candidates: items });
  }
  async function rankCandidates() {
    const value = (await request(
      `/candidate-sets/${candidateSetId}/semantic-rankings`,
      "POST"
    )) as { id: string; job?: { id: string } };
    setRankingSetId(value.id);
    if (value.job?.id) setJobId(value.job.id);
  }
  async function refreshRanking() {
    const ranking = await request(`/semantic-rankings/${rankingSetId}`),
      items = (await request(
        `/semantic-rankings/${rankingSetId}/candidates?after=0&limit=50`
      )) as typeof ranked;
    setRanked(items);
    setResult({ ranking, candidates: items });
  }
  async function selectFinalClips() {
    const value = (await request(
      `/semantic-rankings/${rankingSetId}/final-selections`,
      "POST"
    )) as { id: string; job?: { id: string } };
    setSelectionSetId(value.id);
    if (value.job?.id) setJobId(value.job.id);
  }
  async function refreshFinalClips() {
    const selection = await request(`/final-selection-sets/${selectionSetId}`),
      items = (await request(
        `/final-selection-sets/${selectionSetId}/clips`
      )) as typeof finalClips;
    setFinalClips(items);
    setResult({ selection, clips: items });
  }
  async function renderFinalClips() {
    const value = (await request(
      `/final-selection-sets/${selectionSetId}/renders`,
      "POST"
    )) as { id: string; job?: { id: string } };
    setRenderSetId(value.id);
    if (value.job?.id) setJobId(value.job.id);
  }
  async function refreshRenderedClips() {
    const value = (await request(`/clip-render-sets/${renderSetId}`)) as {
      clips: typeof renderedClips;
    };
    setRenderedClips(value.clips);
    setResult(value);
  }
  async function previewRenderedClip(id: string) {
    const grant = (await request(
      `/clip-render-sets/${renderSetId}/clips/${id}/download`
    )) as { url: string };
    setPreview(grant.url);
  }
  async function generateCaptions(id: string) {
    const value = (await request(
      `/clip-render-sets/${renderSetId}/clips/${id}/captions`,
      "POST"
    )) as {
      id: string;
      status: string;
      language: string;
      cueCount: number;
      timelineDurationMs: number;
      groupingVersion: string;
      job?: { id: string };
    };
    setCaptions(current => ({ ...current, [id]: value }));
    if (value.job?.id) setJobId(value.job.id);
  }
  async function refreshCaptions(id: string) {
    const items = (await request(
      `/clip-render-sets/${renderSetId}/clips/${id}/captions`
    )) as Array<{
      id: string;
      status: string;
      language: string;
      cueCount: number;
      timelineDurationMs: number;
      groupingVersion: string;
    }>;
    if (items[0]) setCaptions(current => ({ ...current, [id]: items[0]! }));
  }
  async function downloadCaptions(id: string) {
    const set = captions[id];
    if (!set) return;
    const grant = (await request(`/caption-sets/${set.id}/download`)) as {
      url: string;
    };
    window.open(grant.url, "_blank", "noopener,noreferrer");
  }
  async function generateReframe(id: string) {
    const value = (await request(
      `/rendered-clips/${id}/reframe-plans`,
      "POST"
    )) as {
      id: string;
      status: string;
      sourceWidth: number;
      sourceHeight: number;
      keyframeCount: number;
      job?: { id: string };
    };
    setReframes(current => ({ ...current, [id]: value }));
    if (value.job?.id) setJobId(value.job.id);
  }
  async function previewReframe(id: string) {
    const plans = (await request(
      `/rendered-clips/${id}/reframe-plans`
    )) as Array<{
      id: string;
      status: string;
      sourceWidth: number;
      sourceHeight: number;
      keyframeCount: number;
    }>;
    const plan = plans[0];
    if (!plan) return;
    setReframes(current => ({ ...current, [id]: plan }));
    if (plan.status === "READY")
      setReframeKeys(
        (await request(
          `/reframe-plans/${plan.id}/keyframes`
        )) as typeof reframeKeys
      );
  }
  async function composeFinal(id: string) {
    const caption = captions[id],
      reframe = reframes[id];
    if (!caption || !reframe) return;
    const value = (await request(
      `/rendered-clips/${id}/final-compositions`,
      "POST",
      { captionSetId: caption.id, reframePlanSetId: reframe.id }
    )) as (typeof compositions)[string];
    setCompositions(current => ({ ...current, [id]: value }));
    if (value.job?.id) setJobId(value.job.id);
  }
  async function refreshComposition(id: string) {
    const items = (await request(
      `/rendered-clips/${id}/final-compositions`
    )) as Array<(typeof compositions)[string]>;
    if (items[0]) setCompositions(current => ({ ...current, [id]: items[0]! }));
  }
  async function downloadComposition(id: string) {
    const composition = compositions[id];
    if (!composition) return;
    const grant = (await request(
      `/final-compositions/${composition.id}/download`
    )) as { url: string };
    setPreview(grant.url);
  }
  async function composeEnhanced(id: string) {
    const caption = captions[id],
      reframe = reframes[id];
    if (!caption || !reframe) return;
    const value = (await request(
      `/rendered-clips/${id}/enhanced-compositions`,
      "POST",
      {
        captionSetId: caption.id,
        reframePlanSetId: reframe.id,
        presentationProfile
      }
    )) as (typeof enhanced)[string];
    setEnhanced(current => ({ ...current, [id]: value }));
    if (value.job?.id) setJobId(value.job.id);
  }
  async function refreshEnhanced(id: string) {
    const items = (await request(
      `/rendered-clips/${id}/enhanced-compositions`
    )) as Array<(typeof enhanced)[string]>;
    if (items[0]) setEnhanced(current => ({ ...current, [id]: items[0]! }));
  }
  async function downloadEnhanced(id: string) {
    const composition = enhanced[id];
    if (!composition) return;
    const grant = (await request(
      `/enhanced-compositions/${composition.id}/download`
    )) as { url: string };
    setPreview(grant.url);
  }
  async function createProject() {
    const value = (await request("/projects", "POST", {
      title: projectTitle
    })) as { id: string };
    setProjectId(value.id);
  }
  async function attachProjectSource() {
    if (!projectId || !assetId) return;
    await request(`/projects/${projectId}/source`, "POST", {
      videoAssetId: assetId
    });
  }
  async function startWorkflow() {
    const value = (await request(
      `/projects/${projectId}/workflow-runs`,
      "POST",
      { targetOutputProfile: "ENHANCED", presentationProfile }
    )) as { id: string };
    setWorkflowRunId(value.id);
  }
  async function refreshWorkflow() {
    const value = (await request(
      `/projects/${projectId}/workflow-runs/${workflowRunId}`
    )) as typeof workflow;
    setWorkflow(value);
    if (value?.status === "COMPLETED")
      setResult(
        await request(
          `/projects/${projectId}/workflow-runs/${workflowRunId}/clips`
        )
      );
  }
  async function cancelWorkflow() {
    setWorkflow(
      (await request(
        `/projects/${projectId}/workflow-runs/${workflowRunId}/cancel`,
        "POST"
      )) as typeof workflow
    );
  }
  async function retryWorkflow() {
    setWorkflow(
      (await request(
        `/projects/${projectId}/workflow-runs/${workflowRunId}/retry`,
        "POST"
      )) as typeof workflow
    );
  }
  const activeReframe = Object.values(reframes).find(
      item => item.status === "READY"
    ),
    activeKey =
      [...reframeKeys]
        .reverse()
        .find(item => item.timestampMs <= videoTime * 1000) ?? reframeKeys[0];
  if (!developmentConsoleEnabled)
    return (
      <main>
        <p>Redirecting to projects…</p>
      </main>
    );
  return (
    <main>
      <h1>Phase 1K pipeline validation console</h1>
      <p>
        Development-only validation UI. Uploads go directly to private object
        storage.
      </p>
      <label>
        User external ID
        <input value={user} onChange={e => setUser(e.currentTarget.value)} />
      </label>
      <label>
        Workspace ID
        <input
          value={workspace}
          onChange={e => setWorkspace(e.currentTarget.value)}
        />
      </label>
      <form onSubmit={create}>
        <button disabled={!workspace}>Create synthetic job</button>
      </form>
      <label>
        Job ID
        <input value={jobId} onChange={e => setJobId(e.currentTarget.value)} />
      </label>
      <div className="actions">
        <button onClick={() => void request(`/jobs/${jobId}`)}>Refresh</button>
        <button onClick={() => void request(`/jobs/${jobId}/cancel`, "POST")}>
          Cancel
        </button>
        <button onClick={() => void request(`/jobs/${jobId}/retry`, "POST")}>
          Retry
        </button>
        <button onClick={() => void request(`/jobs/${jobId}/artifacts`)}>
          Artifacts
        </button>
      </div>
      <form onSubmit={uploadMedia}>
        <label>
          MP4 file
          <input
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            onChange={event => setFile(event.currentTarget.files?.[0] ?? null)}
          />
        </label>
        <button disabled={!workspace || !file}>Upload and finalize</button>
      </form>
      <section>
        <h2>Project workflow</h2>
        <label>
          Project title
          <input
            value={projectTitle}
            onChange={event => setProjectTitle(event.currentTarget.value)}
          />
        </label>
        <button
          disabled={!workspace || !projectTitle.trim()}
          onClick={() => void createProject()}
        >
          Create project
        </button>
        <label>
          Project ID
          <input
            value={projectId}
            onChange={event => setProjectId(event.currentTarget.value)}
          />
        </label>
        <button
          disabled={!projectId || !assetId}
          onClick={() => void attachProjectSource()}
        >
          Attach uploaded video
        </button>
        <button disabled={!projectId} onClick={() => void startWorkflow()}>
          Start automatic workflow
        </button>
        <label>
          Workflow run ID
          <input
            value={workflowRunId}
            onChange={event => setWorkflowRunId(event.currentTarget.value)}
          />
        </label>
        <button
          disabled={!projectId || !workflowRunId}
          onClick={() => void refreshWorkflow()}
        >
          Refresh workflow
        </button>
        <button disabled={!workflowRunId} onClick={() => void cancelWorkflow()}>
          Cancel workflow
        </button>
        <button
          disabled={!workflowRunId || workflow?.status !== "FAILED"}
          onClick={() => void retryWorkflow()}
        >
          Retry failed work
        </button>
        {workflow && (
          <div>
            <p>
              {workflow.status} · {workflow.currentStage} · {workflow.progress}%
              {workflow.failureCode ? ` · ${workflow.failureCode}` : ""}
            </p>
            <progress value={workflow.progress} max={100} />
            <ul>
              {workflow.clips.map(clip => (
                <li key={clip.id}>
                  Clip #{clip.finalRank}: {clip.status}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <label>
        Asset ID
        <input
          value={assetId}
          onChange={event => setAssetId(event.currentTarget.value)}
        />
      </label>
      <button disabled={!assetId} onClick={() => void refreshMedia()}>
        Refresh media
      </button>
      <button disabled={!assetId} onClick={() => void transcribe()}>
        Request transcription
      </button>
      <label>
        Transcript ID
        <input
          value={transcriptId}
          onChange={event => setTranscriptId(event.currentTarget.value)}
        />
      </label>
      <button disabled={!transcriptId} onClick={() => void refreshTranscript()}>
        Refresh transcript and timing
      </button>
      <button
        disabled={!transcriptId}
        onClick={() => void generateCandidates()}
      >
        Generate structural candidates
      </button>
      <label>
        Candidate Set ID
        <input
          value={candidateSetId}
          onChange={event => setCandidateSetId(event.currentTarget.value)}
        />
      </label>
      <button
        disabled={!candidateSetId}
        onClick={() => void refreshCandidates()}
      >
        Refresh candidates
      </button>
      <button disabled={!candidateSetId} onClick={() => void rankCandidates()}>
        Request semantic ranking
      </button>
      <label>
        Semantic Ranking Set ID
        <input
          value={rankingSetId}
          onChange={event => setRankingSetId(event.currentTarget.value)}
        />
      </label>
      <button disabled={!rankingSetId} onClick={() => void refreshRanking()}>
        Refresh semantic ranking
      </button>
      <button disabled={!rankingSetId} onClick={() => void selectFinalClips()}>
        Request final range selection
      </button>
      <label>
        Final Selection Set ID
        <input
          value={selectionSetId}
          onChange={event => setSelectionSetId(event.currentTarget.value)}
        />
      </label>
      <button
        disabled={!selectionSetId}
        onClick={() => void refreshFinalClips()}
      >
        Refresh final ranges
      </button>
      <button
        disabled={!selectionSetId}
        onClick={() => void renderFinalClips()}
      >
        Render final clips
      </button>
      <label>
        Clip Render Set ID
        <input
          value={renderSetId}
          onChange={event => setRenderSetId(event.currentTarget.value)}
        />
      </label>
      <button
        disabled={!renderSetId}
        onClick={() => void refreshRenderedClips()}
      >
        Refresh rendered clips
      </button>
      {preview && (
        <div style={{ position: "relative", display: "inline-block" }}>
          <video
            ref={player}
            controls
            src={preview}
            onTimeUpdate={event =>
              setVideoTime(event.currentTarget.currentTime)
            }
          />
          {activeReframe && activeKey && (
            <div
              style={{
                position: "absolute",
                pointerEvents: "none",
                border: "3px solid #22d3ee",
                left: `${(activeKey.cropX / activeReframe.sourceWidth) * 100}%`,
                top: `${(activeKey.cropY / activeReframe.sourceHeight) * 100}%`,
                width: `${(activeKey.cropWidth / activeReframe.sourceWidth) * 100}%`,
                height: `${(activeKey.cropHeight / activeReframe.sourceHeight) * 100}%`
              }}
            >
              <span style={{ background: "#000c", color: "white" }}>
                {activeKey.strategy} · focus {activeKey.focusX.toFixed(2)},{" "}
                {activeKey.focusY.toFixed(2)}
                {activeKey.confidence === null
                  ? ""
                  : ` · ${activeKey.confidence.toFixed(2)}`}
              </span>
            </div>
          )}
        </div>
      )}
      {thumbnail && <img src={thumbnail} alt="Generated media thumbnail" />}
      {candidates.map(candidate => (
        <article key={candidate.id}>
          <button
            onClick={() => {
              if (player.current) {
                player.current.currentTime = candidate.startMs / 1000;
                void player.current.play();
              }
            }}
          >
            Preview #{candidate.rank}
          </button>
          <p>
            {candidate.startMs}–{candidate.endMs} ms ({candidate.durationMs} ms)
          </p>
          <p>{candidate.text}</p>
          <small>
            candidate {candidate.candidateScore} · boundary{" "}
            {candidate.boundaryScore} · context {candidate.contextScore} ·
            density {candidate.speechDensityScore}
          </small>
        </article>
      ))}
      {ranked.map(item => (
        <article key={`${rankingSetId}-${item.semanticRank}`}>
          <button
            onClick={() => {
              if (player.current) {
                player.current.currentTime = item.clipCandidate.startMs / 1000;
                void player.current.play();
              }
            }}
          >
            Preview semantic #{item.semanticRank}
          </button>
          <p>
            Structural rank #{item.clipCandidate.rank} ·{" "}
            {item.clipCandidate.startMs}–{item.clipCandidate.endMs} ms
          </p>
          <p>{item.clipCandidate.text}</p>
          <small>
            structural {item.clipCandidate.candidateScore} · semantic{" "}
            {item.semanticScore} · hook {item.hookScore} · standalone{" "}
            {item.standaloneScore} · coherence {item.coherenceScore} · payoff{" "}
            {item.payoffScore} · interest {item.interestScore} · emotion{" "}
            {item.emotionalIntensityScore}
          </small>
          <p>{item.reason}</p>
        </article>
      ))}
      {finalClips.map(item => (
        <article key={item.id}>
          <button
            onClick={() => {
              if (player.current) {
                player.current.currentTime = item.finalStartMs / 1000;
                void player.current.play();
              }
            }}
          >
            Preview final range #{item.finalRank}
          </button>
          <p>
            Before: {item.originalStartMs}–{item.originalEndMs} ms · After:{" "}
            {item.finalStartMs}–{item.finalEndMs} ms
          </p>
          <p>
            Start delta {(item.originalStartMs - item.finalStartMs) / 1000}s ·
            end delta {(item.finalEndMs - item.originalEndMs) / 1000}s ·{" "}
            {item.selectedRangeOptionId}
          </p>
          <p>{item.text}</p>
          <small>
            semantic {item.semanticScore.semanticScore} · structural{" "}
            {item.clipCandidate.candidateScore}
          </small>
          <p>{item.boundaryAdjustmentReason}</p>
        </article>
      ))}
      <label>
        Enhanced caption profile
        <select
          value={presentationProfile}
          onChange={event =>
            setPresentationProfile(
              event.currentTarget.value as "CLEAN" | "BOLD_HIGHLIGHT"
            )
          }
        >
          <option value="CLEAN">Clean</option>
          <option value="BOLD_HIGHLIGHT">Bold highlight</option>
        </select>
      </label>
      {renderedClips.map(item => {
        const caption = captions[item.id],
          reframe = reframes[item.id],
          composition = compositions[item.id],
          enhancedComposition = enhanced[item.id];
        return (
          <article key={item.id}>
            <button onClick={() => void previewRenderedClip(item.id)}>
              Play source clip #{item.finalRank}
            </button>
            <button onClick={() => void generateCaptions(item.id)}>
              Generate captions
            </button>
            <button onClick={() => void refreshCaptions(item.id)}>
              Refresh captions
            </button>
            {caption?.status === "READY" && (
              <button onClick={() => void downloadCaptions(item.id)}>
                Download VTT
              </button>
            )}
            <button onClick={() => void generateReframe(item.id)}>
              Generate reframe plan
            </button>
            <button onClick={() => void previewReframe(item.id)}>
              Preview crop plan
            </button>
            <button
              disabled={
                caption?.status !== "READY" || reframe?.status !== "READY"
              }
              onClick={() => void composeFinal(item.id)}
            >
              Render baseline vertical video
            </button>
            <button onClick={() => void refreshComposition(item.id)}>
              Refresh baseline video
            </button>
            {composition?.status === "READY" && (
              <button onClick={() => void downloadComposition(item.id)}>
                Play baseline MP4
              </button>
            )}
            <button
              disabled={
                caption?.status !== "READY" || reframe?.status !== "READY"
              }
              onClick={() => void composeEnhanced(item.id)}
            >
              Render enhanced captions
            </button>
            <button onClick={() => void refreshEnhanced(item.id)}>
              Refresh enhanced video
            </button>
            {enhancedComposition?.status === "READY" && (
              <button onClick={() => void downloadEnhanced(item.id)}>
                Play enhanced MP4
              </button>
            )}
            <p>
              {item.requestedStartMs}–{item.requestedEndMs} ms · requested{" "}
              {item.requestedDurationMs} ms · verified {item.actualDurationMs}{" "}
              ms
            </p>
            <p>
              {item.width}×{item.height} · {item.fileSizeBytes} bytes
            </p>
            {caption && (
              <p>
                Captions: {caption.status} · {caption.language} ·{" "}
                {caption.cueCount} cues · {caption.timelineDurationMs} ms ·{" "}
                {caption.groupingVersion}
              </p>
            )}
            {reframe && (
              <p>
                Reframe: {reframe.status} · {reframe.keyframeCount} keyframes
              </p>
            )}
            {composition && (
              <p>
                Baseline video: {composition.status} · {composition.outputWidth}
                ×{composition.outputHeight}
                {composition.video
                  ? ` · ${composition.video.durationMs} ms · ${composition.video.fileSizeBytes} bytes`
                  : ""}
              </p>
            )}
            {enhancedComposition && (
              <p>
                Enhanced video: {enhancedComposition.status} ·{" "}
                {enhancedComposition.presentationProfile} ·{" "}
                {enhancedComposition.highlightableWordCount} highlighted words ·{" "}
                {enhancedComposition.fallbackCueCount} cue fallbacks
                {enhancedComposition.video
                  ? ` · ${enhancedComposition.video.durationMs} ms · ${enhancedComposition.video.fileSizeBytes} bytes`
                  : ""}
              </p>
            )}
          </article>
        );
      })}
      <pre>{JSON.stringify(result, null, 2)}</pre>
    </main>
  );
}
