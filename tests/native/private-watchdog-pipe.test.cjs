'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path');

for(const mode of ['parent-kill','stale','wrong-identity','bad-protocol','normal']){
 test('real watchdog pipe '+mode,{timeout:10000},async()=>{
  const modulePath=path.resolve(__dirname,'private-gce-controller.cjs');
  const program=`
   const {monitorPythonWatchdog}=require(process.argv[1]);
   const kind=process.argv[4];let time=0;
   const w=monitorPythonWatchdog(process.stdin,Number(process.argv[2]),process.argv[3],()=>process.ppid,()=>time);
   (async()=>{await w.ready();console.log('READY');w.subscribe(code=>{console.log(code);process.exit(0)});
   if(kind==='stale')time=13000;
   if(kind==='normal')setTimeout(()=>{w.assertHealthy();console.log('HEALTHY');process.exit(0)},600);
   })().catch(e=>{console.log(e.message);process.exit(1)});
  `;
  const python=`
import os,sys,subprocess,time,json
mode=sys.argv[3];nonce='ab'*16
p=subprocess.Popen([sys.argv[4],'-e',sys.argv[1],sys.argv[2],str(os.getpid()),nonce,mode],stdin=subprocess.PIPE)
def send(seq,identity=nonce):
 p.stdin.write((json.dumps(dict(pid=os.getpid(),nonce=identity,seq=seq,sentAt=time.time_ns()//1000000))+'\\n').encode());p.stdin.flush()
send(1)
time.sleep(.4)
if mode=='parent-kill':time.sleep(30)
elif mode=='wrong-identity':send(2,'cd'*16)
elif mode=='bad-protocol':p.stdin.write(b'invalid\\n');p.stdin.flush()
elif mode=='normal':send(2)
p.wait(timeout=5)
  `;
  const parent=spawn(process.platform==='win32'?'python':'python3',['-c',python,program,modulePath,mode,process.execPath],{stdio:['ignore','pipe','pipe']});
  let log='';
  parent.stdout.on('data',chunk=>{log+=chunk;if(mode==='parent-kill'&&log.includes('READY'))parent.kill('SIGKILL');});
  await once(parent,'close');
  assert.match(log,/READY/);
  const expected={'parent-kill':/PYTHON_WATCHDOG_(EXITED|PIPE_CLOSED)/,stale:/HEARTBEAT_STALE/,'wrong-identity':/IDENTITY_CHANGED/,'bad-protocol':/PROTOCOL_FAILURE/,normal:/HEALTHY/};
  assert.match(log,expected[mode]);
 });
}
