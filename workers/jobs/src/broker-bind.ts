import { isIP } from 'node:net';

/** Bind a numeric private/loopback address only. Operator DNS is for clients;
 * wildcard/public host listeners are not an authorized deployment shortcut. */
export function privateBrokerBind(host: unknown): host is string {
  if(typeof host!=='string')return false;
  if(isIP(host)===4){const [a,b]=host.split('.').map(Number);
    return a===127||a===10||(a===172&&b!>=16&&b!<=31)||(a===192&&b===168);}
  return isIP(host)===6&&(host==='::1'||/^f[cd]/i.test(host));
}
