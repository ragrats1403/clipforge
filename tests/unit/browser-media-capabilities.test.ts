import {describe, expect, it} from 'vitest';
import {assertMediaCapabilities, type CodecEvidence} from '../e2e/browser-media.js';
const supported = (): CodecEvidence => ({version: 'installed Chrome', executable: 'chrome.exe', mime: {video: 'probably', audio: 'probably', combined: 'probably'}, capabilities: {video: true, audio: true, combined: true}});
describe('codec-dependent browser gate', () => {
  it('accepts all required codecs and MediaCapabilities', () => expect(() => assertMediaCapabilities(supported())).not.toThrow());
  for (const key of ['video', 'audio', 'combined']) {
    it(`rejects missing ${key} MIME without fallback`, () => {const evidence = supported(); evidence.mime[key] = ''; expect(() => assertMediaCapabilities(evidence)).toThrow('BROWSER_CODEC_UNSUPPORTED');});
    it(`rejects unsupported ${key} decoding capability`, () => {const evidence = supported(); evidence.capabilities[key] = false; expect(() => assertMediaCapabilities(evidence)).toThrow('BROWSER_CODEC_UNSUPPORTED');});
  }
});
