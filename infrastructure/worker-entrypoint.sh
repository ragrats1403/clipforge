#!/bin/sh
set -eu
if [ "${REFRAME_PROVIDER:-local-center-fallback}" = "local-onnx-face" ]; then
  test -f "${REFRAME_MODEL_PATH:?REFRAME_MODEL_PATH is required}"
  actual="$(sha256sum "$REFRAME_MODEL_PATH" | awk '{print $1}')"
  test "$actual" = "${REFRAME_MODEL_SHA256:?REFRAME_MODEL_SHA256 is required}"
fi
exec node dist/main.js
