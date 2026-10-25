/* global process, console */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validateStagingRelease } from './validate-staging-release.mjs';

export const DESTINATION = 'us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images';
export const COMPONENTS = ['web', 'api', 'worker', 'migrate'];
export const SOURCE_COMMIT = '7d39f98d19874dc97a133ab2e5c0190950d74e04';
const evidenceHash = 'b283c358f6c5f2622cb06d9a05c39746194d04cb4a5de7c506c967fb5c716bb2';
export function assertContext(e) {
  if (e.GITHUB_REPOSITORY !== 'ragrats1403/clipforge' || e.GITHUB_REPOSITORY_ID !== '1429269280' ||
      e.GITHUB_REPOSITORY_OWNER_ID !== '91531302' || e.GITHUB_ACTOR_ID !== '91531302' ||
      e.GITHUB_EVENT_NAME !== 'workflow_dispatch' || e.GITHUB_REF !== 'refs/heads/main' ||
      !/^[a-f0-9]{40}$/.test(e.APPROVED_REVISION ?? '') || e.GITHUB_SHA !== e.APPROVED_REVISION ||
      e.TRANSFER_ENABLED !== 'true') throw Error('Approved manual main revision and enabled transfer required');
}
export function targets(lock, evidence) {
  validateStagingRelease(lock, evidence.toString('utf8'));
  if (lock.repository !== 'ragrats1403/clipforge' || lock.sourceCommit !== SOURCE_COMMIT ||
      lock.releaseAcceptance !== 'RELEASE_VERIFIED' || lock.platform !== 'linux/amd64' ||
      lock.evidenceSha256 !== evidenceHash || createHash('sha256').update(evidence).digest('hex') !== evidenceHash ||
      Object.keys(lock.images).sort().join() !== [...COMPONENTS].sort().join()) throw Error('Approved release lock/evidence required');
  return COMPONENTS.map(component => {
    const source = lock.images[component];
    if (!new RegExp(`^ghcr\\.io/ragrats1403/clipforge/clip-${component}@sha256:[a-f0-9]{64}$`).test(source)) throw Error('Invalid locked source');
    return { component, source, digest: source.split('@')[1], destination: `${DESTINATION}/clip-${component}:${SOURCE_COMMIT}` };
  });
}
export function validateIndex(raw, digest) {
  if (`sha256:${createHash('sha256').update(raw).digest('hex')}` !== digest) throw Error('Exact OCI index digest mismatch');
  const index = JSON.parse(raw);
  const amd64 = index.manifests?.filter(m => m.platform?.os === 'linux' && m.platform?.architecture === 'amd64');
  if (amd64?.length !== 1 || !/^sha256:[a-f0-9]{64}$/.test(amd64[0].digest)) throw Error('Exactly one Linux AMD64 manifest required');
  return amd64[0].digest;
}
function command(binary, args) {
  const result = spawnSync(binary, args, { encoding: 'utf8', timeout: 900_000, maxBuffer: 16 * 1024 * 1024 });
  // Never echo arbitrary tool stderr, auth configuration or credentials.
  if (result.error || result.status !== 0) throw Error(`${binary} operation failed; no automatic retry`);
  return result.stdout;
}
export function main(e = process.env, dependencies = {}) {
  assertContext(e);
  const run = dependencies.command ?? command;
  const lock = JSON.parse(readFileSync('infrastructure/releases/staging-7d39f98.lock.json', 'utf8'));
  const images = targets(lock, readFileSync('infrastructure/releases/staging-7d39f98.evidence.json'));
  const inspect = ref => run('skopeo', ['inspect', '--authfile', e.REGISTRY_AUTH_FILE, '--raw', `docker://${ref}`]);
  // Check EVERY source before any upload. A 403/404 is a permission/availability blocker, never permission to rebuild.
  for (const row of images) {
    const raw = inspect(row.source);
    row.platformDigest = validateIndex(raw, row.digest);
    const config = JSON.parse(run('skopeo', ['inspect', '--authfile', e.REGISTRY_AUTH_FILE, '--config', `docker://${row.source.split('@')[0]}@${row.platformDigest}`]));
    if (config.architecture !== 'amd64' || config.os !== 'linux' ||
        config.config?.Labels?.['org.opencontainers.image.revision'] !== SOURCE_COMMIT ||
        config.config?.Labels?.['org.opencontainers.image.source'] !== 'https://github.com/ragrats1403/clipforge') throw Error('Source image identity mismatch');
  }
  const existing = JSON.parse(run('gcloud', ['artifacts', 'docker', 'images', 'list', DESTINATION, '--include-tags', '--project=inspiring-tower-423517-i6', '--format=json']));
  // First controlled handoff only. Existing contents require a separate reviewed resume plan.
  if (!Array.isArray(existing) || existing.length) throw Error('Destination must be empty; refusing overwrite or unapproved resume');
  const report = { schemaVersion: 1, sourceCommit: SOURCE_COMMIT, workflowCommit: e.GITHUB_SHA, status: 'INCOMPLETE', images: [] };
  const save = () => writeFileSync('artifact-registry-transfer.json', JSON.stringify(report, null, 2));
  save();
  try {
    for (const row of images) {
      run('skopeo', ['copy', '--all', '--preserve-digests', '--authfile', e.REGISTRY_AUTH_FILE, `docker://${row.source}`, `docker://${row.destination}`]);
      const destinationRaw = inspect(row.destination);
      if (validateIndex(destinationRaw, row.digest) !== row.platformDigest) throw Error('Destination platform mismatch');
      // Verify by digest independently of immutable tag resolution.
      validateIndex(inspect(`${row.destination.split(':')[0]}@${row.digest}`), row.digest);
      report.images.push({ ...row, deploymentReference: `${row.destination.split(':')[0]}@${row.digest}`, status: 'EXACT_DIGEST_VERIFIED' });
      save();
    }
    report.status = 'MIRROR_VERIFIED';
  } finally { save(); }
  console.log('Four exact OCI indexes mirrored and independently verified');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
