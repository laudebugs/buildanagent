/** Stops waiting for something as soon as a signal aborts. */

/** Asks for something, and settles as its answer does. It rejects as soon as `signal` aborts. */
export async function answerUntilAborted<T>(
  ask: (signal: AbortSignal) => T | Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  const gaveUp = Promise.withResolvers<never>();
  const giveUp = () => gaveUp.reject(signal.reason);
  signal.addEventListener("abort", giveUp, { once: true });
  try {
    return await Promise.race([(async () => ask(signal))(), gaveUp.promise]);
  } finally {
    signal.removeEventListener("abort", giveUp);
  }
}
