#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PUBLIC_IP="${1:-$(terraform output -raw public_ip 2>/dev/null || true)}"
KEY_PATH="${SSH_KEY_PATH:-$HOME/.ssh/oracle-ai-staging}"
if [[ -z "$PUBLIC_IP" ]]; then
  echo "Usage: ./verify-instance.sh <public-ip> (or run after Terraform apply)" >&2
  exit 2
fi
if [[ ! -f "$KEY_PATH" ]]; then
  echo "SSH private key not found at $KEY_PATH" >&2
  exit 1
fi

echo "Waiting for cloud-init and verifying $PUBLIC_IP..."
ssh -i "$KEY_PATH" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 ubuntu@"$PUBLIC_IP" 'cloud-init status --wait >/dev/null'
ssh -i "$KEY_PATH" ubuntu@"$PUBLIC_IP" 'set -eu
  hostname
  uname -a
  uname -m
  cat /etc/os-release
  nproc
  free -h
  df -h
  lsblk
  docker version
  docker compose version
  docker info >/dev/null
  test "$(uname -m)" = "aarch64"
  test "$(nproc)" -eq 2
  grep -q "VERSION_ID=\"24.04\"" /etc/os-release
  mem_kb=$(awk "/MemTotal/ {print \$2}" /proc/meminfo)
  test "$mem_kb" -ge 10000000
  systemctl is-enabled docker
  systemctl is-active docker
  sudo ufw status verbose
'
echo "Instance verification passed: Ubuntu 24.04, ARM64, 2 CPUs, approximately 12 GB RAM, and Docker are available."
