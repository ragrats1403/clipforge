import { describe, expect, it } from "vitest";
import { workflowFailureMessage } from "../../apps/web/app/projects/workflow-failure.js";

describe("project workflow failure guidance", () => {
  it("identifies demo transcription instead of blaming the uploaded video", () => {
    expect(
      workflowFailureMessage({
        failureCode: "CANDIDATE_SET_NOT_ELIGIBLE",
        transcriptSummary: { provider: "deterministic-test", wordCount: 6 }
      })
    ).toContain("returned 6 words instead of transcribing your video");
  });

  it("keeps genuine no-candidate results distinct from demo transcription", () => {
    expect(
      workflowFailureMessage({
        failureCode: "NO_CANDIDATES_FOUND",
        transcriptSummary: { provider: "whisper-http", wordCount: 120 }
      })
    ).toContain("Transcription completed, but no clip moments met");
  });
});
