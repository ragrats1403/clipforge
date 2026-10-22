import { resolve } from 'node:path';
import { test,expect } from '@playwright/test';
import { authenticateCreator } from './mfa.js';

const fixture=resolve('tests/e2e/.generated/creator-journey.mp4');

test('creator retries one authoritative failed stage and the workflow resumes',async({page})=>{
  const identity=await authenticateCreator(page,'Retry Creator'),query=`workspace=${encodeURIComponent(identity.workspaceId)}`,title=`Retry journey ${Date.now()}`;await page.goto(`/projects?${query}`);await page.getByRole('button',{name:'New project'}).first().click();await page.getByLabel('Project title').fill(title);await page.getByRole('button',{name:'Create Project'}).click();await expect(page.getByRole('heading',{name:title})).toBeVisible();await page.getByLabel('Upload source video').setInputFiles(fixture);
  await expect.poll(async()=>page.getByText(/Source status:/).textContent(),{timeout:120_000}).toContain('READY');await page.getByRole('button',{name:'Process Video'}).click();
  await expect.poll(async()=>page.getByText(/Workflow:/).textContent(),{timeout:120_000,message:'injected transcription failure reaches product UI'}).toContain('FAILED');await expect(page.getByRole('button',{name:'Retry failed work',exact:true})).toBeVisible();await page.getByRole('button',{name:'Retry failed work',exact:true}).click();
  await expect.poll(async()=>page.getByText(/Workflow:/).textContent(),{timeout:6*60_000,message:'retried authoritative job resumes the automatic workflow'}).toContain('COMPLETED');await expect(page.locator('article').filter({hasText:'Clip #1'})).toContainText('READY');
});
