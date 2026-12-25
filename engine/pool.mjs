/** Limits how many background jobs run at once. */
export function createSlotPool(max) {
  const active = new Set();
  return {
    get size() {
      return active.size;
    },
    /** Waits for a free slot, then starts `task()` and returns its promise without waiting for it to finish. */
    async start(task) {
      while (active.size >= max) {
        await Promise.race(active).catch(() => {});
      }
      const job = Promise.resolve().then(task);
      active.add(job);
      const release = () => active.delete(job);
      job.then(release, release);
      return { job };
    },
  };
}
