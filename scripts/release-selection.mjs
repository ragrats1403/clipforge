export function publishingSelection(e) {
  if(e.GITHUB_REPOSITORY!=='ragrats1403/clipforge' || e.GITHUB_ACTOR_ID!=='91531302' || e.GITHUB_EVENT_NAME!=='workflow_dispatch' || e.GITHUB_REF!=='refs/heads/main' || e.PUBLISH_ENABLED!=='true' || e.PRIVATE_CONFIRMED!=='true' || !(e.ALLOWED_ACTORS??'').split(',').map(x=>x.trim()).includes(e.GITHUB_ACTOR_ID) || !/^[a-f0-9]{40}$/.test(e.APPROVED_SOURCE_REVISION??''))throw Error('Approved private manual main publication required');
  const selections={all:['web','api','worker','migrate'],web:['web'],api:['api'],worker:['worker'],migrate:['migrate'],'api-worker':['api','worker']};
  if(!Object.hasOwn(selections,e.REQUESTED_IMAGE))throw Error('Unsupported/empty image selection');
  return selections[e.REQUESTED_IMAGE];
}
