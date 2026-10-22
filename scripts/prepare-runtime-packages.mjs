import { readFile, writeFile } from 'node:fs/promises';
const packages=['ai-engine','caption-engine','config','database','queue','reframe-engine','shared','storage','video-engine'];
for(const name of packages){const path=new URL(`../packages/${name}/package.json`,import.meta.url),value=JSON.parse(await readFile(path,'utf8'));value.exports={'.':name==='database'?'./dist/src/index.js':'./dist/index.js',...(name==='config'?{'./load-repository-env':'./dist/load-repository-env.js'}:{})};await writeFile(path,`${JSON.stringify(value,null,2)}\n`);}
