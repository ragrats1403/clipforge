#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$(uname -m)" != "aarch64" ]]; then echo "Expected aarch64; found $(uname -m)" >&2; exit 1; fi
. /etc/os-release
if [[ "${ID:-}" != "ubuntu" || "${VERSION_ID:-}" != "24.04" ]]; then echo "Expected Ubuntu 24.04; found ${PRETTY_NAME:-unknown}" >&2; exit 1; fi

uname -a
cat /etc/os-release
nproc
free -h
df -h
lsblk

sudo apt-get update
sudo apt-get install -y ca-certificates curl git jq openssl ufw
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"

sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

sudo install -d -m 0750 -o "$USER" -g "$USER" /opt/clip-app/{repo,env,backups,models,maintenance,releases}
docker version
docker compose version
docker info
echo "Bootstrap complete. Log out and back in once so Docker group membership takes effect."
