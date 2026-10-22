// Read-only comparison. Never restores or migrates the canonical database.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const run=args=>execFileSync('docker',['exec','infrastructure-postgres-1',...args],{encoding:'utf8',maxBuffer:20_000_000,stdio:['pipe','pipe','pipe']});
const prior=run(['pg_restore','--data-only','--no-owner','--no-acl','--file','-','/tmp/phase3f1e-canonical.dump']);
const current=run(['pg_dump','-U','clip_dev','-d','clip_platform','--data-only','--no-owner','--no-acl']);
function tables(text){const data=new Map();let name,rows=[];for(const line of text.replaceAll('\r','').split('\n')){if(line.startsWith('COPY ')){name=line.split(' (')[0].slice(5);rows=[];}else if(name&&line==='\\.'){data.set(name,{count:rows.length,hash:createHash('sha256').update(rows.sort().join('\n')).digest('hex')});name=undefined;}else if(name)rows.push(line);}return data;}
const a=tables(prior),b=tables(current),different=[];
for(const name of new Set([...a.keys(),...b.keys()]))if(JSON.stringify(a.get(name))!==JSON.stringify(b.get(name)))different.push({table:name,beforeCount:a.get(name)?.count,afterCount:b.get(name)?.count});
const sequences=t=>t.split('\n').filter(l=>l.startsWith('SELECT pg_catalog.setval')).sort();
console.log(JSON.stringify({comparedTables:a.size,currentTables:b.size,differentTables:different,sequencesEqual:JSON.stringify(sequences(prior))===JSON.stringify(sequences(current))}));
if(different.length)process.exitCode=1;
