/* global process, fetch, AbortSignal, console */
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { URL, pathToFileURL } from 'node:url';
import { associationEvidence, assessImageRelease } from './ghcr-release-policy.mjs';

const exec = promisify(execFile);
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const indexTypes = new Set(['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json']);
const imageTypes = new Set(['application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json']);
const compressedTypes = new Set(['application/vnd.oci.image.layer.v1.tar+gzip', 'application/vnd.oci.image.layer.v1.tar+zstd', 'application/vnd.docker.image.rootfs.diff.tar.gzip']);
export class VerificationError extends Error {}
function requireCheck(ok, message) { if (!ok) throw new VerificationError(message); }
const hash = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

async function docker(args) {
  const env = { ...process.env }; delete env.GH_TOKEN;
  return (await exec('docker', args, { env, timeout: 600_000, maxBuffer: 4 * 1024 * 1024 })).stdout;
}

// No token in argv, logs, build args, release artifacts or external redirects.
async function verifyImage(input, { request = fetch, runDocker = docker, onRegistryEvidence = () => {} } = {}, enforcePrivacy = true) {
  const { repository, sha, component, image, digest, token, actor } = input;
  requireCheck(repository === 'ragrats1403/clipforge', 'Unexpected repository');
  requireCheck(/^[a-f0-9]{40}$/.test(sha ?? ''), 'Invalid source SHA');
  requireCheck(['web', 'api', 'worker', 'migrate'].includes(component), 'Unexpected image component');
  const packageName = `clipforge/clip-${component}`, registryPath = `ragrats1403/${packageName}`;
  requireCheck(image === `ghcr.io/${registryPath}` && digestPattern.test(digest ?? ''), 'Invalid image identity or digest');
  requireCheck(typeof token === 'string' && token.length > 0 && actor === 'ragrats1403', 'Missing approved actor/token');

  async function read(url, headers) {
    let response;
    try { response = await request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) }); }
    catch { throw new VerificationError('Registry or GitHub request failed'); }
    requireCheck(response.ok, `Required metadata unavailable (HTTP ${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    requireCheck(bytes.length <= 4 * 1024 * 1024, 'Oversized registry metadata');
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); }
    catch { throw new VerificationError('Invalid registry or GitHub JSON'); }
    return { value, bytes, headers: response.headers, status: response.status };
  }
  const apiHeaders = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  async function checkPrivacy() {
    const { value: repo } = await read(`https://api.github.com/repos/${repository}`, apiHeaders);
    requireCheck(repo.full_name === repository && repo.private === true, 'Repository must remain private');
    const { value: pkg, status: httpStatus } = await read(`https://api.github.com/users/ragrats1403/packages/container/${encodeURIComponent(packageName)}`, apiHeaders);
    requireCheck(pkg.name === packageName && pkg.package_type === 'container' && pkg.owner?.login === 'ragrats1403', 'Package identity mismatch');
    requireCheck(pkg.visibility === 'private', 'Package must remain private');
    const association = associationEvidence(pkg);
    requireCheck(!['API_ASSOCIATION_INVALID', 'API_ASSOCIATION_MISMATCH'].includes(association.status), 'Package repository identity mismatch or invalid association evidence');
    return { ...association, httpStatus, packageName };
  }
  const before = enforcePrivacy ? await checkPrivacy() : null;
  const tokenUrl = new URL('https://ghcr.io/token');
  tokenUrl.searchParams.set('service', 'ghcr.io'); tokenUrl.searchParams.set('scope', `repository:${registryPath}:pull`);
  const { value: registryAuth } = await read(tokenUrl.toString(), { Authorization: `Basic ${Buffer.from(`${actor}:${token}`).toString('base64')}` });
  const bearer = registryAuth.token ?? registryAuth.access_token;
  requireCheck(typeof bearer === 'string' && bearer.length > 0, 'Registry pull authorization unavailable');
  const registryHeaders = { Authorization: `Bearer ${bearer}`, Accept: [...indexTypes, ...imageTypes].join(', ') };
  const blobs = new Map();
  function addBlob(descriptor) {
    requireCheck(descriptor && digestPattern.test(descriptor.digest ?? '') && Number.isSafeInteger(descriptor.size) && descriptor.size > 0, 'Invalid blob descriptor');
    requireCheck(!blobs.has(descriptor.digest) || blobs.get(descriptor.digest) === descriptor.size, 'Conflicting shared blob size');
    blobs.set(descriptor.digest, descriptor.size);
  }
  async function manifest(id, size) {
    const data = await read(`https://ghcr.io/v2/${registryPath}/manifests/${id}`, registryHeaders);
    requireCheck(hash(data.bytes) === id, 'Registry manifest digest mismatch');
    const declared = data.headers.get('docker-content-digest');
    requireCheck(!declared || declared === id, 'Registry digest header mismatch');
    requireCheck(size === undefined || data.bytes.length === size, 'Manifest descriptor size mismatch');
    requireCheck(data.value.schemaVersion === 2, 'Unsupported manifest schema');
    addBlob({ digest: id, size: data.bytes.length });
    return data.value;
  }
  const root = await manifest(digest);
  const tagged = await read(`https://ghcr.io/v2/${registryPath}/manifests/${sha}`, registryHeaders);
  requireCheck(hash(tagged.bytes) === digest, 'Source tag does not match published digest');
  let selected, platformDigest = digest;
  function accountManifest(value) {
    requireCheck(imageTypes.has(value.mediaType) && Array.isArray(value.layers), 'Unsupported image manifest');
    addBlob(value.config); for (const layer of value.layers) addBlob(layer);
  }
  if (indexTypes.has(root.mediaType)) {
    requireCheck(Array.isArray(root.manifests) && root.manifests.length > 0 && root.manifests.length <= 32, 'Invalid image index');
    const runnable = root.manifests.filter(d => d.platform?.os === 'linux' && d.platform?.architecture === 'amd64');
    requireCheck(runnable.length === 1, 'Exactly one Linux amd64 image is required');
    for (const descriptor of root.manifests) {
      requireCheck(imageTypes.has(descriptor.mediaType), 'Unsupported child manifest'); addBlob(descriptor);
      const child = await manifest(descriptor.digest, descriptor.size); accountManifest(child);
      if (descriptor === runnable[0]) { selected = child; platformDigest = descriptor.digest; }
      else requireCheck(descriptor.platform?.os === 'unknown' && descriptor.platform?.architecture === 'unknown' && descriptor.annotations?.['vnd.docker.reference.type'] === 'attestation-manifest', 'Unexpected runnable platform');
    }
  } else { accountManifest(root); selected = root; }
  requireCheck(selected.layers.length > 0 && selected.layers.every(l => compressedTypes.has(l.mediaType)), 'Runnable layers must declare supported compression');
  const layerSizes = new Map(selected.layers.map(l => [l.digest, l.size]));
  const compressedLayerBytes = [...layerSizes.values()].reduce((sum, size) => sum + size, 0);
  const registryReferencedBytes = [...blobs.values()].reduce((sum, size) => sum + size, 0);
  requireCheck(Number.isSafeInteger(registryReferencedBytes), 'Invalid aggregate registry size');
  const compressedLayers = [...layerSizes].map(([digest, bytes]) => ({ digest, bytes }));
  onRegistryEvidence({ digest, platformDigest, compressedLayers, compressedLayerBytes, registryReferencedBytes });

  const reference = `${image}@${digest}`;
  try { await runDocker(['pull', '--platform', 'linux/amd64', reference]); }
  catch { throw new VerificationError('Authenticated digest pull failed'); }
  let local;
  try { local = JSON.parse(await runDocker(['image', 'inspect', reference])); }
  catch { throw new VerificationError('Pulled image inspection failed'); }
  requireCheck(Array.isArray(local) && local.length === 1, 'Pulled image is missing');
  const actual = local[0];
  // Classic stores expose config IDs; containerd stores may expose index/platform
  // manifest IDs. Only verified nodes of this exact content graph are accepted.
  requireCheck([selected.config.digest, platformDigest, digest].includes(actual.Id) && actual.RepoDigests?.includes(reference), 'Pulled image digest/config mismatch');
  requireCheck(actual.Os === 'linux' && actual.Architecture === 'amd64', 'Pulled platform mismatch');
  requireCheck(actual.Config?.Labels?.['org.opencontainers.image.revision'] === sha && actual.Config?.Labels?.['org.opencontainers.image.source'] === `https://github.com/${repository}`, 'Pulled source identity mismatch');
  requireCheck(Number.isSafeInteger(actual.Size) && actual.Size > 0, 'Unpacked image size unavailable');
  const after = enforcePrivacy ? await checkPrivacy() : null; // Identity/privacy remain strict pre/post checks.
  const result = { schemaVersion: 1, image, commit: sha, digest, platformDigest, platform: 'linux/amd64', ...(enforcePrivacy ? { visibility: 'private', restAssociation: after, associationSnapshots: { before, after } } : {}), repository, authenticatedDigestPull: true, manifestIntegrityVerified: true, sourceIdentityVerified: true, compressedLayers, compressedLayerBytes, registryReferencedBytes, localUnpackedBytes: actual.Size, sizeAccounting: 'Unique runnable compressed layers; registry referenced bytes additionally include config/manifests/attestations. Not billed account storage or deduplication across packages.' };
  if (enforcePrivacy) result.release = assessImageRelease(result);
  return result;
}

// Registry evidence alone never asserts package privacy or GitHub association.
export const verifyRegistryImage = (input, dependencies) => verifyImage(input, dependencies, false);
export const verifyPublishedImage = (input, dependencies) => verifyImage(input, dependencies, true);

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    requireCheck(process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_REF === 'refs/heads/main', 'Manual main dispatch required');
    const result = await verifyPublishedImage({ repository: process.env.GITHUB_REPOSITORY, sha: process.env.IMAGE_SOURCE_REVISION ?? process.env.GITHUB_SHA, component: process.env.COMPONENT, image: process.env.IMAGE, digest: process.env.DIGEST, token: process.env.GH_TOKEN, actor: process.env.GITHUB_ACTOR });
    await writeFile(`release-${process.env.COMPONENT}.json`, `${JSON.stringify(result, null, 2)}\n`);
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${result.image}@${result.digest}: ${result.release.automatedChecks}; PRIVATE; authenticated digest pull PASS; association ${result.restAssociation.status}; release ${result.release.acceptanceStatus}; compressed layers ${result.compressedLayerBytes} bytes; registry referenced ${result.registryReferencedBytes} bytes; local unpacked ${result.localUnpackedBytes} bytes. A successful push is not release approval.\n`);
  } catch (error) {
    console.error(error instanceof VerificationError ? error.message : 'GHCR verification did not complete'); process.exitCode = 1;
  }
}
