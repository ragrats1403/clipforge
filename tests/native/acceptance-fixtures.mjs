// Synthetic domain setup only; this does not stand in for media execution.
export function audioJobFixture({ workspaceId, assetId, transcriptId }) {
  return { workspaceId, videoAssetId: assetId, transcriptId, type: 'TRANSCRIPTION',
    status: 'RUNNING', maxRetries: 0, input: {} };
}
