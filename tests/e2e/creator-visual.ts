import {mkdir} from 'node:fs/promises';
import {expect,type Page} from '@playwright/test';
export async function captureCreator(page:Page,name:string){
 await mkdir('test-results/phase3g',{recursive:true});
 for(const width of [375,768,1280,1920]){
  await page.setViewportSize({width,height:900});
  if(width<=900&&await page.locator('.sidebar').count())await expect.poll(()=>page.locator('.sidebar').evaluate(node=>node.getBoundingClientRect().right),{message:'closed mobile navigation has finished moving off canvas'}).toBeLessThanOrEqual(1);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),{message:`${name} fits ${width}px`}).toBe(true);
  await page.screenshot({path:`test-results/phase3g/${name}-${width}.png`,fullPage:!(await page.getByRole('dialog').count())});
 }
 await page.setViewportSize({width:1280,height:900});
}
