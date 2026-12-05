// Offline topology/configuration admission. It never creates networks or starts services.
import { privateBrokerBind } from '../workers/jobs/src/broker-bind.ts';
const need=(ok,code)=>{if(!ok)throw Error(code);};
const id=value=>/^[a-f0-9]{64}$/.test(value??'');
export function bindPrivateGceTopology(profile, inventory) {
  need(/^[a-f0-9]{16}$/.test(profile.session) && inventory.daemonSession===profile.session &&
    inventory.daemonDataRoot==='/var/tmp/clipforge-media-isolated-'+profile.session+'/docker-data', 'OWNED_DAEMON_REQUIRED');
  need(profile.tlsRoot==='/run/clipforge-private-e2e-'+profile.session && profile.policyFile===profile.tlsRoot+'/runtime.json', 'PRIVATE_CONFIGURATION_PATH_REQUIRED');
  need(id(inventory.networkId) && inventory.networkInternal===true && privateBrokerBind(inventory.gateway) &&
    !inventory.gateway.includes(':') && !/^127\./.test(inventory.gateway), 'OWNED_PRIVATE_GATEWAY_REQUIRED');
  const ips=new Set([inventory.gateway]);
  for(const name of ['postgres','minio','proxy']) {
    const service=inventory.services?.[name];need(service && id(service.id) && service.project==='clip-google-staging' &&
      service.service===name && service.networkId===inventory.networkId && privateBrokerBind(service.ip) &&
      !service.ip.includes(':') && !/^127\./.test(service.ip) && !ips.has(service.ip), 'OWNED_SERVICE_REQUIRED');ips.add(service.ip);
  }
  need(/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(profile.workerFingerprint) &&
    profile.workerId==='private-gce-'+profile.session, 'PINNED_WORKER_IDENTITY_REQUIRED');
  return { broker: { host:inventory.gateway,port:19443,ca:profile.tlsRoot+'/ca.crt',cert:profile.tlsRoot+'/broker.crt',
    key:profile.tlsRoot+'/broker.key',policy:profile.policyFile,runtimeScript:'/var/lib/clipforge-private-e2e-'+profile.session+'/native/host/workers/media-isolation/runtime.py',
    stagingRoot:'/var/lib/clipforge-private-e2e-'+profile.session+'/stage',peers:[{fingerprint:profile.workerFingerprint,workerId:profile.workerId}] },
    privateServiceAddresses:{postgres:inventory.services.postgres.ip,minio:inventory.services.minio.ip,proxy:inventory.services.proxy.ip},
    workerExtraHost:inventory.gateway,workerUid:10001,workerKeyOwner:'0:10001',workerKeyMode:'0440',
    browserForward:{local:'127.0.0.1:18443',remote:inventory.services.proxy.ip+':443',via:'existing pinned SSH over IAP'},
    createsPublicListener:false,originalDaemonTouched:false };
}

export function validatePrivateGceCompose(config, expected) {
  const services=config.services??{};
  const project=expected.projectName??'clip-google-staging';
  need(project==='clip-google-staging'||/^clip-parity-[a-f0-9]{12}$/.test(project),'PRIVATE_COMPOSE_IDENTITY_REQUIRED');
  need(config.name===project && config.networks?.default?.internal===true, 'PRIVATE_COMPOSE_IDENTITY_REQUIRED');
  for(const role of ['web','api','worker','migrate']) need(/^(?:.+@)?sha256:[a-f0-9]{64}$/.test(expected.images?.[role]??'') &&
    services[role]?.image===expected.images[role] && !services[role].build,'VERIFIED_RELEASE_IMAGE_REQUIRED');
  for(const service of Object.values(services).filter(x=>!x.profiles?.length)) {
    need(service.restart==='no' && service.pull_policy==='never' && !service.ports?.length && service.network_mode!=='host', 'PRIVATE_NO_RESTART_OR_PORTS_REQUIRED');
    need(!service.volumes?.some(x=>/docker\.sock|containerd\.sock/.test(JSON.stringify(x))), 'WORKLOAD_CONTROL_SOCKET_DENIED');
  }
  need(services.worker.environment?.WORKER_CONCURRENCY==='1' && services.worker.scale===1 &&
    services.ollama.environment?.OLLAMA_NUM_PARALLEL==='1', 'SINGLE_JOB_REQUIRED');
  if (services.proxy) {
    for (const [target,logical] of [['/data','caddy-data'],['/config','private-caddy-config']]) {
      const mounts=services.proxy.volumes?.filter(x=>x.target===target)??[];
      need(mounts.length===1 && mounts[0].type==='volume' && mounts[0].source===logical &&
        Object.hasOwn(config.volumes??{},logical) && !config.volumes[logical]?.external &&
        (!config.volumes[logical]?.name || config.volumes[logical].name===project+'_'+logical),
        'PRIVATE_PROXY_NAMED_VOLUME_REQUIRED');
    }
  }
  if (services['minio-init']) {
    const logical='private-minio-init-data',mounts=services['minio-init'].volumes?.filter(x=>x.target==='/data')??[];
    need(mounts.length===1 && mounts[0].type==='volume' && mounts[0].source===logical &&
      Object.hasOwn(config.volumes??{},logical) && !config.volumes[logical]?.external &&
      (!config.volumes[logical]?.name || config.volumes[logical].name===project+'_'+logical),
      'PRIVATE_INITIALIZER_NAMED_VOLUME_REQUIRED');
  }
  return {status:'OFFLINE_PRIVATE_COMPOSE_VALIDATED',deploymentAuthorized:false};
}
