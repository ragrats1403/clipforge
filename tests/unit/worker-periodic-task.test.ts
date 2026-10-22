import { expect, it, vi } from 'vitest';
import { periodicTask } from '../../workers/jobs/src/periodic-task.js';

it('contains dependency failure, reports only a safe error name and retries next tick', async () => {
  const action = vi.fn().mockRejectedValueOnce(new Error('sensitive connection detail')).mockResolvedValueOnce(undefined);
  const report = vi.fn(), run = periodicTask('outbox.publish', action, report);
  await expect(run()).resolves.toBeUndefined();
  expect(report).toHaveBeenCalledExactlyOnceWith({ task: 'outbox.publish', errorName: 'Error' });
  await expect(run()).resolves.toBeUndefined();
  expect(action).toHaveBeenCalledTimes(2);
});

it('does not overlap slow operations and resumes after completion', async () => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const action = vi.fn().mockReturnValueOnce(gate).mockResolvedValueOnce(undefined);
  const run = periodicTask('outbox.reconcile', action, vi.fn());
  const first = run(); await run(); expect(action).toHaveBeenCalledTimes(1);
  finish(); await first; await run(); expect(action).toHaveBeenCalledTimes(2);
});

it('contains synchronous action failures and reporter failures', async () => {
  const run = periodicTask('email.reconcile', () => { throw new Error('temporary failure'); }, () => { throw new Error('logger failure'); });
  await expect(run()).resolves.toBeUndefined();
  await expect(run()).resolves.toBeUndefined();
});
