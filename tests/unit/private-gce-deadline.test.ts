import { expect, it, vi } from 'vitest';
import { runtimeLimits, validateDeadline, verifyStartedInstance } from '../../prototypes/controlled-startup/controller.js';
const base=Date.parse('2026-11-12T00:00:00Z');
const vm={id:'fixed',status:'RUNNING',lastStartTimestamp:new Date(base+1000).toISOString(),scheduling:{maxRunDuration:{seconds:'1800'},instanceTerminationAction:'STOP',automaticRestart:false},resourceStatus:{scheduling:{terminationTimestamp:new Date(base+1801000).toISOString()}}};
const receipt={requestedAt:new Date(base).toISOString(),requestedMonotonicMs:0,observedRunningAt:new Date(base+2000).toISOString()};
it('keeps the proposed private envelope separate from native authorization',()=>{
 expect(runtimeLimits('private-e2e')).toEqual({sessionMs:2100000,earlyStopMs:1500000});
 expect(runtimeLimits('native-acceptance')).toEqual({sessionMs:900000,earlyStopMs:480000});
 expect(()=>validateDeadline(vm,receipt,new Date(base+300000).toISOString(),'fixed',1800,'private-e2e')).not.toThrow();
 expect(()=>validateDeadline(vm,receipt,new Date(base+300000).toISOString(),'fixed',1800,'native-acceptance')).toThrow('RUNTIME_PROFILE_INVALID');
 expect(()=>validateDeadline({...vm,scheduling:{...vm.scheduling,maxRunDuration:{seconds:'720'}},resourceStatus:{scheduling:{terminationTimestamp:new Date(base+721000).toISOString()}}},receipt,new Date(base+300000).toISOString(),'fixed',720,'private-e2e')).toThrow('RUNTIME_PROFILE_INVALID');
});
it.each([300000,1499000])('reserves external STOP from the original clock after %i ms staging',async(elapsedAtEntry)=>{
 vi.useFakeTimers();try{
 let elapsed=elapsedAtEntry;const stop=vi.fn(async()=>({})),requestStop=vi.fn(),entered=vi.fn();let done=false;
 const pending=verifyStartedInstance({api:{get:vi.fn(async()=>vm),stop},clock:{monotonicMs:()=>elapsed,wallNow:()=>new Date(base+elapsed).toISOString(),sleep:async()=>{}},start:receipt,expectedId:'fixed',profile:'private-e2e',nativeSeconds:1800,guestTimeoutMs:1500000,watchdog:{assertHealthy:()=>{},requestStop},verifyGuest:signal=>{entered();return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('stalled workflow')),{once:true}));}}).then(result=>{done=true;return result;});
 await vi.advanceTimersByTimeAsync(0);expect(entered).toHaveBeenCalledOnce();
 await vi.advanceTimersByTimeAsync(1500000-elapsedAtEntry-1);expect(done).toBe(false);
 elapsed=1500000;await vi.advanceTimersByTimeAsync(1);expect((await pending).verificationPassed).toBe(false);expect(requestStop).toHaveBeenCalledOnce();expect(stop).toHaveBeenCalledOnce();
 }finally{vi.useRealTimers();}
});
