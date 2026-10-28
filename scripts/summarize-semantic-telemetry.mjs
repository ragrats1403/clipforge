// Offline only: no Docker, network, model, database or cloud operations.
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const units={B:1,kB:1000,KB:1000,MB:1000**2,GB:1000**3,TB:1000**4,KiB:1024,MiB:1024**2,GiB:1024**3,TiB:1024**4};
export function parseDockerMemoryBytes(value){
  if(typeof value!=='string')throw new Error('Memory value must be a size string');
  const match=/^\s*((?:\d+(?:\.\d*)?|\.\d+))\s*(B|kB|KB|MB|GB|TB|KiB|MiB|GiB|TiB)\s*$/.exec(value);
  if(!match)throw new Error('Unsupported Docker memory format');
  const bytes=Number(match[1])*units[match[2]];
  if(!Number.isFinite(bytes)||bytes>Number.MAX_SAFE_INTEGER)throw new Error('Memory size exceeds safe numeric range');
  return bytes;
}
const numeric=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
export function summarizeSemanticResources(rows){
  const summary={evidenceType:'OFFLINE_RESOURCE_SUMMARY',sampleCount:rows.length,invalidSampleCount:0,invalidMemoryReadings:0,invalidCpuReadings:0,peakHostUsedKiB:null,minimumHostAvailableKiB:null,maximumSwapUsedKiB:null,containerPeaks:[]};
  const peaks=new Map();
  for(const row of rows){
    if(!row||typeof row!=='object'||Array.isArray(row)){summary.invalidSampleCount++;continue;}
    for(const [input,output,minimum] of [['hostUsedKiB','peakHostUsedKiB',false],['hostAvailableKiB','minimumHostAvailableKiB',true],['swapUsedKiB','maximumSwapUsedKiB',false]]){
      if(numeric(row[input]))summary[output]=summary[output]===null?row[input]:(minimum?Math.min(summary[output],row[input]):Math.max(summary[output],row[input]));
    }
    for(const stat of Array.isArray(row.stats)?row.stats:[]){
      if(!stat||typeof stat.Name!=='string')continue;
      let peak=peaks.get(stat.Name);
      if(!peak){peak={name:stat.Name,peakMemoryBytes:null,peakCpuPercent:null};peaks.set(stat.Name,peak);}
      try{
        const parts=typeof stat.MemUsage==='string'?stat.MemUsage.split('/'):[];
        if(parts.length!==2)throw new Error('Expected usage and limit');
        const used=parseDockerMemoryBytes(parts[0]);parseDockerMemoryBytes(parts[1]);
        peak.peakMemoryBytes=peak.peakMemoryBytes===null?used:Math.max(peak.peakMemoryBytes,used);
      }catch{summary.invalidMemoryReadings++;}
      if(typeof stat.CPUPerc==='string'&&/^\s*(?:\d+(?:\.\d*)?|\.\d+)\s*%\s*$/.test(stat.CPUPerc)){
        const cpu=Number(stat.CPUPerc.replace('%','').trim());
        if(Number.isFinite(cpu))peak.peakCpuPercent=peak.peakCpuPercent===null?cpu:Math.max(peak.peakCpuPercent,cpu);
        else summary.invalidCpuReadings++;
      }else summary.invalidCpuReadings++;
    }
  }
  summary.containerPeaks=[...peaks.values()].sort((a,b)=>a.name.localeCompare(b.name));
  return summary;
}
export function summarizeSemanticJsonLines(text){
  const rows=[];let malformedLines=0;
  for(const line of text.split(/\r?\n/)){if(!line.trim())continue;try{rows.push(JSON.parse(line));}catch{malformedLines++;}}
  return {...summarizeSemanticResources(rows),malformedLines};
}
export function main(args){
  if(args.length!==2)throw new Error('Usage: node scripts/summarize-semantic-telemetry.mjs INPUT.jsonl NEW_OUTPUT.json');
  if(resolve(args[0])===resolve(args[1]))throw new Error('Input and output must differ');
  const result=summarizeSemanticJsonLines(readFileSync(args[0],'utf8'));
  // Exclusive creation preserves both raw evidence and previous summaries.
  writeFileSync(args[1],`${JSON.stringify(result,null,2)}\n`,{flag:'wx',mode:0o600});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{main(process.argv.slice(2));}catch{console.error('Offline telemetry summary failed; input and existing output preserved.');process.exitCode=1;}
}
