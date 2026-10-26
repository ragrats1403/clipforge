import {createHash} from 'node:crypto';
import {assembleReleaseManifest,assembleMixedReleaseManifest,COMPONENTS,RELEASE_REPOSITORY} from './ghcr-release-policy.mjs';

export function validateStagingRelease(lock, evidenceText) {
  if(lock?.schemaVersion===2)return validateMixedLock(lock,evidenceText);
  if(lock?.schemaVersion!==1 || lock.repository!==RELEASE_REPOSITORY || lock.platform!=='linux/amd64' ||
    lock.deploymentAuthorized!==false || lock.releaseAcceptance!=='RELEASE_VERIFIED' ||
    !/^[a-f0-9]{40}$/.test(lock.sourceCommit ?? '') || !/^[a-f0-9]{64}$/.test(lock.evidenceSha256 ?? '')) throw Error('Invalid preparation lock');
  if(createHash('sha256').update(evidenceText).digest('hex')!==lock.evidenceSha256) throw Error('Release evidence checksum mismatch');
  const evidence=JSON.parse(evidenceText);
  if(evidence.sourceCommit!==lock.sourceCommit || evidence.workflowRunUrl!==lock.publicationRun ||
    Object.keys(lock.images ?? {}).sort().join(',')!==[...COMPONENTS].sort().join(',')) throw Error('Release identity mismatch');
  const reviews=evidence.images.map(i=>i.release?.manualAssociation?.evidence).filter(Boolean);
  const verified=assembleReleaseManifest(lock.sourceCommit,evidence.images,reviews);
  if(verified.acceptanceStatus!=='RELEASE_VERIFIED')throw Error('Release gates incomplete');
  for(const component of COMPONENTS){
    const image=verified.images.find(i=>i.image===`ghcr.io/${RELEASE_REPOSITORY}/clip-${component}`);
    if(lock.images[component]!==`${image.image}@${image.digest}`)throw Error('Image digest mismatch');
  }
  return {sourceCommit:lock.sourceCommit,images:4,status:'PREPARATION_VALIDATED',deploymentAuthorized:false};
}


function validateMixedLock(lock, text) {
  if(lock.repository!==RELEASE_REPOSITORY || lock.platform!=='linux/amd64' || lock.deploymentAuthorized!==false || lock.releaseAcceptance!=='RELEASE_VERIFIED' || createHash('sha256').update(text).digest('hex')!==lock.evidenceSha256)throw Error('Invalid mixed release lock/checksum');
  const evidence=JSON.parse(text);
  const reviews=evidence.images?.map(i=>i.release?.manualAssociation?.evidence).filter(Boolean);
  const verified=assembleMixedReleaseManifest(lock.releaseVersion,evidence.images,reviews);
  if(evidence.releaseSchemaVersion!==2 || evidence.repository!==RELEASE_REPOSITORY || evidence.releaseVersion!==lock.releaseVersion || verified.acceptanceStatus!=='RELEASE_VERIFIED' || Object.keys(lock.images??{}).sort().join()!==[...COMPONENTS].sort().join() || Object.keys(lock.sourceCommits??{}).sort().join()!==[...COMPONENTS].sort().join())throw Error('Mixed release incomplete/identity mismatch');
  for(const component of COMPONENTS){const i=verified.images.find(i=>i.image===`ghcr.io/${RELEASE_REPOSITORY}/clip-${component}`);if(lock.images[component]!==`${i.image}@${i.digest}` || lock.sourceCommits[component]!==i.commit)throw Error('Mixed digest/revision mismatch');}
  return {releaseVersion:lock.releaseVersion,images:4,status:'PREPARATION_VALIDATED',deploymentAuthorized:false};
}
