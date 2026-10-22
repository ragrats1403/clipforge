#!/usr/bin/env bash
set -Eeuo pipefail

root="${CLIP_DEPLOY_ROOT:-/opt/clip-app}"
repo="$root/repo"
env_file="$root/env/staging.env"
stamp="$(date -u +%Y%m%d-%H%M%S)"
target="$root/backups/$stamp"
compose=(-f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml)
mkdir -p "$target/objects"
cd "$repo"
export APP_ENV_FILE="$env_file"

postgres_id="$(docker compose --env-file "$env_file" "${compose[@]}" ps -q postgres)"
[[ -n "$postgres_id" ]] || { echo "PostgreSQL is not running" >&2; exit 1; }
docker compose --env-file "$env_file" "${compose[@]}" exec -T postgres sh -eu -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl' > "$target/postgres.dump"
docker compose --env-file "$env_file" "${compose[@]}" run --rm --no-deps --entrypoint /bin/sh -v "$target/objects:/backup" minio-init -eu -c 'mc alias set source http://minio:9000 "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY" >/dev/null; mc mirror --overwrite "source/$S3_BUCKET" /backup'
object_count="$(find "$target/objects" -type f | wc -l)"
jq -n --arg createdAt "$(date -u +%FT%TZ)" --argjson objectCount "$object_count" '{createdAt:$createdAt,postgresFile:"postgres.dump",objectDirectory:"objects",objectCount:$objectCount,encrypted:false}' > "$target/manifest.json"
find "$root/backups" -mindepth 1 -maxdepth 1 -type d -mtime +7 -print -exec rm -rf -- {} +
echo "$target"
