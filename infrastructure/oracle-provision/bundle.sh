#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUTPUT="${1:-$ROOT_DIR/oracle-provision.tar.gz}"
PARENT_DIR="$(dirname "$ROOT_DIR")"

tar \
  --exclude='oracle-provision/.terraform' \
  --exclude='oracle-provision/*.tfstate' \
  --exclude='oracle-provision/*.tfstate.*' \
  --exclude='oracle-provision/terraform.tfvars' \
  --exclude='oracle-provision/*.auto.tfvars' \
  --exclude='oracle-provision/tfplan*' \
  --exclude='oracle-provision/*.tar.gz' \
  -C "$PARENT_DIR" -czf "$OUTPUT" oracle-provision

echo "Created safe Cloud Shell bundle: $OUTPUT"
