import {describe,it,expect} from 'vitest';
import {privateBrokerBind} from '../../workers/jobs/src/broker-bind.js';
describe('private host broker bind admission',()=>{
  it.each(['127.0.0.1','10.2.3.4','172.16.0.1','172.31.255.254','192.168.65.1','::1','fd00::1','fc00::1'])('allows explicit private %s',host=>expect(privateBrokerBind(host)).toBe(true));
  it.each(['0.0.0.0','::','8.8.8.8','172.15.0.1','172.32.0.1','192.169.0.1','localhost','127.0.0.1.evil','2130706433','fe80::1',null])('rejects wildcard, public or ambiguous %s',host=>expect(privateBrokerBind(host)).toBe(false));
});
