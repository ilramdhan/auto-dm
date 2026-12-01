import "server-only";

/**
 * Client-side time limits for database calls.
 *
 * A pooled socket can die silently while a serverless instance is frozen (the pooler or a NAT drops
 * it without a FIN/RST). A query sent on it then never gets an answer and never errors, so the
 * connection-error retry in `retry.ts` can't help and the page hangs until the platform kills the
 * function (300 s on Vercel). These helpers turn such a hang into a {@link DbQueryTimeoutError},
 * which `isTransientDbError` treats as retryable, and let the caller drop the dead pool.
 */
export const DB_QUERY_TIMEOUT_CODE = "DB_QUERY_TIMEOUT";

export class DbQueryTimeoutError extends Error {
  override readonly name = "DbQueryTimeoutError";
  readonly code = DB_QUERY_TIMEOUT_CODE;
  constructor(ms: number) {
    super(`Database call timed out after ${ms} ms`);
  }
}

type Then = PromiseLike<unknown>["then"];

/**
 * Limits a lazy thenable (a postgres.js `PendingQuery`) to `ms` once it is awaited. The object itself
 * is returned with only its `then` replaced, so chained modifiers such as `.values()` (which return
 * the same object) keep working. `onTimeout` runs once when the limit is hit.
 */
export function limitQuery<T extends PromiseLike<unknown>>(query: T, ms: number, onTimeout: () => void): T {
  const originalThen = query.then.bind(query) as Then;
  let limited: Promise<unknown> | undefined;
  const then: Then = (onFulfilled, onRejected) => {
    limited ??= limitPromise(new Promise((resolve, reject) => originalThen(resolve, reject)), ms, onTimeout);
    return limited.then(onFulfilled, onRejected);
  };
  Object.defineProperty(query, "then", { value: then, configurable: true, writable: true });
  return query;
}

/** Rejects with {@link DbQueryTimeoutError} when `promise` hasn't settled after `ms`. */
export function limitPromise<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new DbQueryTimeoutError(ms));
      onTimeout();
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
