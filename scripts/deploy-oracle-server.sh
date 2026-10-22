#!/usr/bin/env bash
set -Eeuo pipefail

revision="${1:?usage: deploy-oracle-server.sh <git-revision>}"
root="${CLIP_DEPLOY_ROOT:-/opt/clip-app}"
repo="$root/repo"
env_file="$root/env/staging.env"
lock_file="$root/maintenance/deploy.lock"
compose=(-f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml)

exec 9>"$lock_file"
flock -n 9 || { echo "Another deployment is active" >&2; exit 1; }
[[ "$(uname -m)" == "aarch64" ]] || { echo "Deployment requires an aarch64 host" >&2; exit 1; }
[[ -d "$repo/.git" ]] || { echo "Missing Git checkout at $repo" >&2; exit 1; }
[[ -f "$env_file" ]] || { echo "Missing staging environment at $env_file" >&2; exit 1; }
chmod 600 "$env_file"

cd "$repo"
git diff --quiet && git diff --cached --quiet || { echo "Deployment checkout has local changes" >&2; exit 1; }
git fetch --prune origin
commit="$(git rev-parse --verify "${revision}^{commit}")"
previous="$(git rev-parse HEAD)"
printf '%s\n' "$previous" > "$root/maintenance/previous-revision"
git checkout --detach "$commit"
printf '%s\n' "$commit" > "$root/maintenance/current-revision"

export APP_ENV_FILE="$env_file" BUILD_COMMIT="$commit" DOCKER_DEFAULT_PLATFORM=linux/arm64
docker compose --env-file "$env_file" "${compose[@]}" config --quiet
docker compose --env-file "$env_file" "${compose[@]}" build api web worker migrate
docker compose --env-file "$env_file" "${compose[@]}" up --abort-on-container-exit --exit-code-from migrate migrate
docker compose --env-file "$env_file" "${compose[@]}" up -d --wait ollama
docker compose --env-file "$env_file" "${compose[@]}" exec -T ollama ollama pull qwen3:4b
docker compose --env-file "$env_file" "${compose[@]}" up -d --remove-orphans --wait postgres redis minio minio-init api worker web proxy

site="$(sed -n 's/^STAGING_SITE_ADDRESS=//p' "$env_file" | tail -1)"
[[ -n "$site" ]] || { echo "STAGING_SITE_ADDRESS is required" >&2; exit 1; }
curl --fail --silent --show-error --retry 10 --retry-delay 3 "$site/api/health/live" >/dev/null
curl --fail --silent --show-error --retry 10 --retry-delay 3 "$site/api/health/ready" >/dev/null
docker compose --env-file "$env_file" "${compose[@]}" ps
docker image prune -f --filter "until=168h"
echo "Deployment healthy at revision $commit"
