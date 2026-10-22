// Read-only UI capture using the existing isolated staging fixture. No credentials are emitted.
import {chromium,expect} from '@playwright/test';
import {readFileSync,mkdirSync} from 'node:fs';
import {stdout} from 'node:process';
const root='.deploy-test-3f1/phase3g-before';mkdirSync(root,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try{
 const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:900}});
 await context.addCookies(JSON.parse(readFileSync('.deploy-test-3f1/real-ai-session.json','utf8')).cookies);
 const page=await context.newPage(),workspace='92f701cf-e6ed-4cf6-890f-5683aeda0c5f',project='be244926-0062-4487-9d25-070246b4cc5d';
 for(const [name,path] of [['projects',`/projects?workspace=${workspace}`],['results',`/projects/${project}?workspace=${workspace}`],['usage',`/usage?workspace=${workspace}`],['plans',`/pricing?workspace=${workspace}`],['security','/security']]){
  await page.goto(`https://localhost:8443${path}`);await page.locator('h1').waitFor();await expect(page.getByRole('button',{name:/Signed in as Real AI/})).toBeVisible();await expect(page.getByLabel('Loading',{exact:true})).toHaveCount(0);
  await page.screenshot({path:`${root}/${name}.png`,fullPage:true});
  if(name==='projects'){await page.getByRole('button',{name:'New project'}).first().click();await page.screenshot({path:`${root}/create-project.png`});}
  if(name==='results'){const edit=page.getByRole('navigation',{name:'Clip editors'}).getByRole('link').first();if(await edit.count()){await edit.click();await page.getByRole('heading',{name:'Edit clip'}).waitFor();await page.screenshot({path:`${root}/editor.png`,fullPage:true});}}
 }
 stdout.write('Read-only staging baseline screenshots captured.\n');
}finally{await browser.close()}
