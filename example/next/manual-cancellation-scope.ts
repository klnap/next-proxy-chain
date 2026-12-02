export async function runManualCancellationScope<T>(
  requestSignal: AbortSignal,
  invoke: (signal: AbortSignal) => T | PromiseLike<T>,
): Promise<T> {
  const controller = new AbortController();
  let rejectCancelled!: (reason: Error) => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    rejectCancelled = reject;
  });
  let failure: Error | undefined;
  const cancel = () => {
    if (failure) return;
    failure = new Error("Request cancelled");
    controller.abort();
    rejectCancelled(failure);
  };
  if (requestSignal.aborted) {
    cancel();
    throw failure;
  }
  requestSignal.addEventListener("abort", cancel, { once: true });
  if (requestSignal.aborted) cancel();
  const work = Promise.resolve().then(() => {
    if (failure) throw failure;
    return invoke(controller.signal);
  });
  try {
    const result = await Promise.race([work, cancelled]);
    if (requestSignal.aborted) {
      cancel();
      throw failure;
    }
    return result;
  } finally {
    requestSignal.removeEventListener("abort", cancel);
    void work.catch(() => {});
  }
}
