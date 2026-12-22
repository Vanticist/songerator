import { availableParallelism } from 'node:os';

/** Default number of ffmpeg processes to run at once: half the cores, 1–6. */
export function defaultConcurrency(): number {
  return Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)));
}

/**
 * Run `fn` over `items` with at most `limit` running at once. Results keep the input order.
 * The first failure stops new work from starting and is rethrown after running work settles.
 */
export async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]!, i);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
  return results;
}
