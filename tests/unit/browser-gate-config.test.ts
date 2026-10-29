import {describe, expect, it} from 'vitest';
import {readFileSync, readdirSync} from 'node:fs';
const source = readFileSync('playwright.browser-gate.config.ts', 'utf8');
const maintained = ['admin-mfa','mfa-security-management','session-auth','creator-journey','creator-ui','security-notifications','retry-journey','url-import','social-url-providers'];
const excluded = ['deployment-readiness','local-session-auth','local-staging-billing','local-staging','production-https','staging-accounting','staging-long-asr','staging-output-modes','staging-provider','staging-real-ai'];
describe('explicit browser coverage catalogue', () => {
  it('accounts for every repository browser spec without silent omission', () => {
    expect(readdirSync('tests/e2e').filter(name => name.endsWith('.spec.ts')).sort()).toEqual([...maintained, ...excluded].map(name => `${name}.spec.ts`).sort());
    for (const name of maintained) expect(source).toContain(`${name}.spec.ts`);
  });
  it('requires explicit Chrome, serial execution, zero retries and first-failure stop', () => {
    expect(source).toContain("channel: 'chrome'");
    expect(source).toContain('workers: 1, retries: 0, maxFailures: 1');
    expect(source).not.toContain('executablePath');
  });
  it('keeps actual playback and progress assertions', () => {
    const creator = readFileSync('tests/e2e/creator-journey.spec.ts', 'utf8');
    expect(creator).toContain('video.play()');
    expect(creator).toContain('currentTime');
    expect(creator).toContain('assertMediaCapabilities(evidence)');
  });
});
