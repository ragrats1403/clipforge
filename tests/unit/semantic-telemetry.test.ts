import {describe,it,expect} from 'vitest';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseDockerMemoryBytes,summarizeSemanticResources,summarizeSemanticJsonLines,main} from '../../scripts/summarize-semantic-telemetry.mjs';

describe('offline semantic resource telemetry',()=>{
  it.each([
    ['0B',0],['128 B',128],['3.299GiB',3.299*1024**3],['3.299 GiB',3.299*1024**3],
    ['420.2MiB',420.2*1024**2],['1.5KiB',1536],['.5GiB',.5*1024**3],['1.GiB',1024**3],
    [' 01.25 MiB ',1.25*1024**2],['2kB',2000],['2KB',2000],['2.25MB',2250000],
    ['1GB',1000000000],['1TB',1000**4],['1TiB',1024**4],['0.0 B',0]
  ])('parses compact/spaced decimal size %s',(input,bytes)=>expect(parseDockerMemoryBytes(input)).toBe(bytes));
  it.each(['','N/A','NaN GiB','Infinity B','-1MiB','1e3B','1,5GiB','1..5MiB','2XB','4','1GiB trailing','999999999999999999GiB'])('rejects invalid or unsafe size %s',input=>expect(()=>parseDockerMemoryBytes(input)).toThrow());
  it('rejects non-string sizes',()=>expect(()=>parseDockerMemoryBytes(12)).toThrow());
  it('keeps multicore CPU percentages and separates used memory from limit',()=>{
    const result=summarizeSemanticResources([
      {hostUsedKiB:12,hostAvailableKiB:8,swapUsedKiB:0,stats:[{Name:'ollama',MemUsage:'3.2GiB / 6GiB',CPUPerc:'206.74%'}]},
      {hostUsedKiB:15,hostAvailableKiB:5,swapUsedKiB:2,stats:[{Name:'ollama',MemUsage:'3.5 GiB / 6 GiB',CPUPerc:'300.1%'}]}
    ]);
    expect(result).toMatchObject({sampleCount:2,peakHostUsedKiB:15,minimumHostAvailableKiB:5,maximumSwapUsedKiB:2,invalidMemoryReadings:0});
    expect(result.containerPeaks).toEqual([{name:'ollama',peakMemoryBytes:3.5*1024**3,peakCpuPercent:300.1}]);
  });
  it('does not lose valid telemetry when another reading is malformed',()=>{
    const result=summarizeSemanticResources([null,{stats:[{Name:'ollama',MemUsage:'N/A',CPUPerc:'bad'},{Name:'ollama',MemUsage:'128MiB / 6GiB',CPUPerc:'10%'}]}]);
    expect(result).toMatchObject({invalidSampleCount:1,invalidMemoryReadings:1,invalidCpuReadings:1});
    expect(result.containerPeaks[0]).toMatchObject({peakMemoryBytes:128*1024**2,peakCpuPercent:10});
  });
  it('marks missing measurements unavailable rather than zero',()=>{
    expect(summarizeSemanticResources([])).toMatchObject({peakHostUsedKiB:null,minimumHostAvailableKiB:null,maximumSwapUsedKiB:null,containerPeaks:[]});
  });
  it('reports truncated JSONL and excludes unrelated sensitive fields',()=>{
    const result=summarizeSemanticJsonLines('{"hostUsedKiB":10,"cookie":"fixture-sensitive-value"}\n{"incomplete":\n');
    expect(result).toMatchObject({sampleCount:1,malformedLines:1,peakHostUsedKiB:10});
    expect(JSON.stringify(result)).not.toContain('fixture-sensitive-value');
  });
  it('writes a new summary without overwriting raw evidence or an existing result',()=>{
    const dir=mkdtempSync(join(tmpdir(),'clip-telemetry-'));
    try{
      const input=join(dir,'samples.jsonl'),output=join(dir,'summary.json');writeFileSync(input,'{"hostUsedKiB":42}\n');
      main([input,output]);const before=readFileSync(output,'utf8');expect(JSON.parse(before).peakHostUsedKiB).toBe(42);
      expect(()=>main([input,output])).toThrow();expect(()=>main([input,input])).toThrow();
      expect(readFileSync(output,'utf8')).toBe(before);expect(readFileSync(input,'utf8')).toBe('{"hostUsedKiB":42}\n');
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
});
