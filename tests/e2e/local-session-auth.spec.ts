import { expect, test } from '@playwright/test';

test('normal local login persists through authenticated hydration and refresh', async ({ page }) => {
  const email = `local-session-${Date.now()}@example.test`;
  const password = 'local session regression password';

  await page.goto('/register');
  await page.getByLabel('Display name').fill('Local Session Regression');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('invalid local password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Invalid email or password.', { exact: true })).toBeVisible();

  await page.getByLabel('Password').fill(password);
  const [loginResponse, meResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/auth/login')),
    page.waitForResponse((response) => response.url().endsWith('/auth/me')),
    page.getByRole('button', { name: 'Sign in' }).click(),
  ]);
  expect(loginResponse.status()).toBe(201);
  const issuedCookie = (await page.context().cookies('http://localhost:3001')).find(
    (item) => item.name === 'clip_session',
  );
  expect(issuedCookie).toBeDefined();
  expect(meResponse.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByText('Signed in as Local Session Regression')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByText('Signed in as Local Session Regression')).toBeVisible();

  const cookie = (await page.context().cookies('http://localhost:3001')).find(
    (item) => item.name === 'clip_session',
  );
  expect(cookie).toMatchObject({ httpOnly: true, secure: false, sameSite: 'Lax', path: '/' });
  expect(await page.evaluate(() => localStorage.getItem('clip_session'))).toBeNull();

  await page.getByRole('button', { name: /Signed in as Local Session Regression/ }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  const [logoutResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/auth/logout')),
    page.getByRole('menuitem', { name: 'Log out' }).click(),
  ]);
  expect(logoutResponse.status()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('failed logout stays authenticated and pricing CTAs use only billing routes',async({page})=>{
  const email=`billing-ui-${Date.now()}@example.test`,password='billing ui regression password';
  await page.goto('/register');await page.getByLabel('Display name').fill('Billing UI Owner');await page.getByLabel('Email').fill(email);await page.getByLabel('Password').fill(password);await page.getByRole('button',{name:'Create account'}).click();
  await expect(page.getByRole('heading',{name:'Verify your email'})).toBeVisible();
  await page.goto('/pricing');
  await expect(page.getByRole('button',{name:/Signed in as Billing UI Owner/})).toBeVisible();
  await expect(page.getByRole('button',{name:'Verify card for trial'})).toBeEnabled();
  await page.getByRole('button',{name:/Signed in as Billing UI Owner/}).click();await expect(page.getByRole('menuitem',{name:'Log out'})).toBeFocused();await page.getByRole('heading',{name:'Choose the capacity that fits your work'}).click();await expect(page.getByRole('menu')).toBeHidden();
  const billingRequests:string[]=[];
  await page.route('http://localhost:3001/billing/**',async route=>{const request=route.request();if(request.method()==='POST'){billingRequests.push(new URL(request.url()).pathname);await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:'http://localhost:3000/pricing?provider=stub'})});return;}await route.continue()});
  await page.getByRole('button',{name:'Verify card for trial'}).click();await page.waitForURL(/provider=stub/);expect(billingRequests).toEqual(['/billing/trial/setup']);
  await page.goto('/pricing');billingRequests.length=0;await page.getByRole('button',{name:'Choose Starter'}).click();await page.waitForURL(/provider=stub/);expect(billingRequests).toEqual(['/billing/checkout']);
  await page.goto('/pricing');await page.route('http://localhost:3001/auth/logout',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Unavailable'})}));await page.getByRole('button',{name:/Signed in as Billing UI Owner/}).click();await page.getByRole('menuitem',{name:'Log out'}).click();await expect(page.getByText('Unable to log out. Please try again.',{exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Choose the capacity that fits your work'})).toBeVisible();
  for(const viewport of[{width:1440,height:900},{width:1280,height:800},{width:768,height:1024},{width:390,height:844}]){await page.setViewportSize(viewport);if(viewport.width<=900)await page.getByRole('button',{name:'Open navigation'}).click();const trigger=page.getByRole('button',{name:/Signed in as Billing UI Owner/});await expect(trigger).toBeVisible();if(await trigger.getAttribute('aria-expanded')==='false')await trigger.click();const menu=page.getByRole('menu');await expect(menu).toBeVisible();const box=await menu.boundingBox();expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(viewport.width);expect(box!.y+box!.height).toBeLessThanOrEqual(viewport.height);await page.keyboard.press('Escape');if(viewport.width<=900)await page.getByRole('complementary').getByRole('button',{name:'Close navigation'}).click()}
});
