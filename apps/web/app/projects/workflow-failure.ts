export type WorkflowFailureDetails = {
  failureCode?: string | null;
  transcriptSummary?: {
    provider: string;
    wordCount: number;
  } | null;
};

export function workflowFailureMessage(run: WorkflowFailureDetails): string {
  const noCandidates = [
    "NO_CANDIDATES_FOUND",
    "CANDIDATE_SET_NOT_ELIGIBLE"
  ].includes(run.failureCode ?? "");

  if (noCandidates && run.transcriptSummary?.provider === "deterministic-test")
    return `This run used demo transcription, which returned ${run.transcriptSummary.wordCount} words instead of transcribing your video. Real Whisper transcription is not running in this local app, so no clips can be generated. Your uploaded video is preserved; connect Whisper before reprocessing this project.`;

  if (run.failureCode === "NO_CANDIDATES_FOUND")
    return "Transcription completed, but no clip moments met the current duration and transcript requirements. Try a video with more continuous speech.";

  if (run.failureCode === "CANDIDATE_SET_NOT_ELIGIBLE")
    return "The generated candidate set is not ready for ranking. Refresh the project; if this persists, inspect the processing details.";

  return run.failureCode ?? "Processing failed.";
}
