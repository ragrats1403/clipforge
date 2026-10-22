import{expect,test}from'@playwright/test';

test('production HTTPS carries a Secure session through registration, login, workspace access, and logout',async({page,context})=>{
  const stamp=Date.now(),email=`https-${stamp}@example.test`,password='correct battery staple phase2d';
  await page.goto('/register');
  await page.getByLabel('Display name').fill('HTTPS Acceptance');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button',{name:'Create account'}).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  let cookie=(await context.cookies()).find(item=>item.name==='clip_session');
  expect(cookie).toMatchObject({httpOnly:true,secure:true,sameSite:'Lax'});
  const me=await page.evaluate(async()=>{const response=await fetch('/api/auth/me',{credentials:'include'});return{status:response.status,body:await response.json()};});
  expect(me.status).toBe(200);
  const workspaceId=(me.body as {workspaces:Array<{workspace:{id:string}}>}).workspaces[0]!.workspace.id;
  const projects=await page.evaluate(async(id)=>{const response=await fetch('/api/projects',{credentials:'include',headers:{'x-workspace-id':id}});return response.status;},workspaceId);
  expect(projects).toBe(200);
  await page.getByRole('button',{name:'Sign out'}).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await context.cookies()).some(item=>item.name==='clip_session')).toBe(false);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page).toHaveURL(/\/projects$/);
  cookie=(await context.cookies()).find(item=>item.name==='clip_session');
  expect(cookie).toMatchObject({httpOnly:true,secure:true,sameSite:'Lax'});
});
