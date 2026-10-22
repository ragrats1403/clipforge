import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { MediaUrlProvidersService } from '../../apps/api/src/media-url-providers.service.js';

const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
apiRequire('reflect-metadata');
const { Module } = apiRequire('@nestjs/common');
const { NestFactory } = apiRequire('@nestjs/core');

it('starts the provider service without requiring its optional HTTP test seam', async () => {
  @Module({ providers: [MediaUrlProvidersService, { provide: 'PRISMA', useValue: {} }, { provide: 'CONFIG', useValue: {} }] })
  class FixtureModule {}
  const app = await NestFactory.createApplicationContext(FixtureModule, { logger: false, abortOnError: false });
  try { expect(app.get(MediaUrlProvidersService)).toBeInstanceOf(MediaUrlProvidersService); }
  finally { await app.close(); }
});
