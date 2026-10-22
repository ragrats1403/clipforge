/** Retry on the next scheduled tick without overlapping a slow dependency call. */
export function periodicTask(task: string, action: () => Promise<unknown>, report: (event: { task: string; errorName: string }) => void) {
  let running = false;
  return async (): Promise<void> => {
    if (running) return;
    running = true;
    try { await action(); }
    catch (error) {
      // Never log database inputs, connection strings, notification bodies or tokens.
      try { report({ task, errorName: error instanceof Error ? error.name : 'UnknownError' }); }
      catch { /* A logging failure must not create an unhandled timer rejection. */ }
    } finally { running = false; }
  };
}
