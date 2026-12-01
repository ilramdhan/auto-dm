import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DbQueryTimeoutError, limitPromise, limitQuery } from "./query-timeout";
import { isTransientDbError } from "./retry";

/** Minimal stand-in for a postgres.js PendingQuery: lazy, chainable `.values()`, thenable. */
function fakeQuery<T>(settle: (resolve: (v: T) => void, reject: (e: unknown) => void) => void) {
  let started = false;
  let promise: Promise<T> | undefined;
  const query = {
    isRaw: false as boolean | "values",
    values() {
      this.isRaw = "values";
      return this;
    },
    then<R1 = T, R2 = never>(
      onFulfilled?: ((v: T) => R1 | PromiseLike<R1>) | null,
      onRejected?: ((e: unknown) => R2 | PromiseLike<R2>) | null,
    ): Promise<R1 | R2> {
      if (!started) {
        started = true;
        promise = new Promise<T>(settle);
      }
      return promise!.then(onFulfilled, onRejected);
    },
  };
  return query;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("limitQuery", () => {
  it("passes results through and keeps chained modifiers", async () => {
    const onTimeout = vi.fn();
    const q = limitQuery(
      fakeQuery<number[]>((resolve) => resolve([1, 2])),
      1000,
      onTimeout,
    );
    const chained = q.values();
    expect(chained).toBe(q);
    await expect(chained).resolves.toEqual([1, 2]);
    expect(q.isRaw).toBe("values");
    vi.runAllTimers();
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("rejects with a transient timeout error when the query never answers", async () => {
    const onTimeout = vi.fn();
    const q = limitQuery(fakeQuery<number>(() => undefined), 1000, onTimeout);
    const result = expect(q).rejects.toBeInstanceOf(DbQueryTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(onTimeout).toHaveBeenCalledTimes(1);
    await q.then(undefined, (err: unknown) => expect(isTransientDbError(err)).toBe(true));
  });

  it("passes query errors through untouched", async () => {
    const boom = Object.assign(new Error("syntax error"), { code: "42601" });
    const q = limitQuery(fakeQuery<number>((_r, reject) => reject(boom)), 1000, vi.fn());
    await expect(q).rejects.toBe(boom);
  });

  it("runs the query once even when awaited twice", async () => {
    const settle = vi.fn((resolve: (v: number) => void) => resolve(7));
    const q = limitQuery(fakeQuery<number>(settle), 1000, vi.fn());
    await expect(q).resolves.toBe(7);
    await expect(q).resolves.toBe(7);
    expect(settle).toHaveBeenCalledTimes(1);
  });
});

describe("limitPromise", () => {
  it("resolves before the limit", async () => {
    await expect(limitPromise(Promise.resolve("ok"), 1000, vi.fn())).resolves.toBe("ok");
  });

  it("times out a hanging transaction", async () => {
    const onTimeout = vi.fn();
    const p = limitPromise(new Promise<never>(() => undefined), 500, onTimeout);
    const result = expect(p).rejects.toBeInstanceOf(DbQueryTimeoutError);
    await vi.advanceTimersByTimeAsync(500);
    await result;
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });
});
