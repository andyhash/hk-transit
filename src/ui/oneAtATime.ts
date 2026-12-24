/**
 * Turns a slow job into one that can be asked for at any moment. It never runs twice at once and is never cut short:
 * requests made meanwhile are answered by a single run straight after.
 */
export function oneAtATime(job: () => Promise<void>): () => Promise<void> {
  let running = false;
  let again = false;
  return async () => {
    again = true;
    if (running) return;
    running = true;
    while (again) {
      again = false;
      await job().catch(() => {});
    }
    running = false;
  };
}
