import { describe, it, expect, vi } from 'vitest';
import { isolatedProbe } from '../../packages/video-engine/src/isolated-probe.js';
import { MediaValidationError } from '@clip/video-engine';
const id = { workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', sha256: 'a'.repeat(64) };
describe('isolated metadata contract', () => {
  it('preserves infrastructure unavailability without exposing broker details', async () => {
    await expect(isolatedProbe(id, 100, { probe: async () => {
      throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', '/private/runtime/path');
    } })).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE', message: 'Trusted media broker is unavailable' });
  });
  it('parses a successful bounded broker response', async () => {
    const probe = vi.fn(async () => JSON.stringify({ format: { format_name: 'mov', duration: '1', size: '100' }, streams: [{ codec_type: 'video', codec_name: 'h264', width: 64, height: 64, avg_frame_rate: '25/1' }] }));
    expect(await isolatedProbe(id, 1000, { probe })).toMatchObject({ durationMs: 1000, width: 64 });
    expect(probe.mock.calls).toHaveLength(1);
  });
  it('fails closed without broker', async () => {
    await expect(isolatedProbe(id, 100)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
  });
  it.each([{ ...id, assetId: '../escape' }, { ...id, operation: 'exec' }, { ...id, input: '/etc/passwd' }])('rejects caller-controlled paths/options', async value => {
    const probe = vi.fn();
    await expect(isolatedProbe(value, 100, { probe })).rejects.toMatchObject({ code: 'MEDIA_PATH_NOT_ALLOWED' });
    expect(probe).not.toHaveBeenCalled();
  });
  it('rejects broker failure and invalid output', async () => {
    for (const probe of [async () => { throw new Error('private host path'); }, async () => 'not-json'])
      await expect(isolatedProbe(id, 100, { probe })).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA', message: 'Isolated probe failed' });
  });
  it('bounds timeout without trusting broker completion', async () => {
    await expect(isolatedProbe(id, 10, { probe: () => new Promise(() => {}) })).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA' });
  });
  it('propagates cancellation', async () => {
    const c = new AbortController();
    const pending = isolatedProbe(id, 1000, { probe: async (_r, signal) => { expect(signal).toBeDefined(); c.abort(); return new Promise(() => {}); } }, c.signal);
    await expect(pending).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA' });
  });
});
