/**
 * A D1 read can stall for about 40 s and then fail with "D1_ERROR: internal error" while the next read answers in
 * 20 ms (live fault 2026-12-28 on /shared/<code>). READ statements only: start the same read again when the last one
 * fails or is still silent after a delay, and return the first answer. Hard limit: 3 reads per call.
 */
export const READ_RETRY_AFTER_MS = [1_500, 3_000] as const;
const PAUSE_AFTER_ERROR_MS = 150;

/** Only faults of the D1 service are worth a second read; a wrong query fails the same way each time. */
export function isTransientD1Error(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : String(cause);
  return /internal error|network connection lost|storage caused object to be reset|reset because its code was updated|cannot resolve D1 DB due to transient issue|currently processing a long-running (export|import)|D1 DB is overloaded|timed? ?out/i.test(message);
}

export function secondTryRead<T>(read: () => Promise<T>, delays: readonly number[] = READ_RETRY_AFTER_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let started = 0;
    let running = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      settle();
    };
    const plan = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(start, ms);
    };
    function start() {
      if (done) return;
      const delay = delays[started];
      started += 1;
      running += 1;
      if (delay !== undefined) plan(delay);
      Promise.resolve().then(read).then(
        (value) => finish(() => resolve(value)),
        (cause) => {
          running -= 1;
          if (done) return;
          if (!isTransientD1Error(cause)) return finish(() => reject(cause));
          if (started <= delays.length) return plan(PAUSE_AFTER_ERROR_MS);
          if (running === 0) finish(() => reject(cause));
        },
      );
    }
    start();
  });
}
