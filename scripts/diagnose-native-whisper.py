"""Read-only native alignment diagnostic; cached existing model, no downloads."""
import json
from faster_whisper import WhisperModel

model = WhisperModel("Systran/faster-whisper-base.en", device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)
original = model.find_alignment
suspect = []

def alignment(*args, **kwargs):
    rows = original(*args, **kwargs)
    for row in rows:
        if row["word"].strip().lower() in ("first", "choose"):
            suspect.append({"word": row["word"], "nativeStart": row["start"], "nativeEnd": row["end"]})
    return rows

model.find_alignment = alignment
segments, info = model.transcribe("/tmp/real-ai-original.flac", temperature=0, word_timestamps=True, vad_filter=False)
segments = list(segments)
print(json.dumps({"duration": info.duration, "vad": False, "windowSeconds": model.feature_extractor.chunk_length, "nativeSuspectWords": suspect, "invalid": [{"start": w.start, "end": w.end} for s in segments for w in s.words if w.end <= w.start]}))
