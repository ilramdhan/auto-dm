import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/env";
import { limitPromise, limitQuery } from "./query-timeout";
import * as schema from "./schema";

/**
 * One pooled client per serverless instance. Supabase's transaction pooler (port 6543)
 * does not support prepared statements, hence `prepare: false`.
 */
const globalForDb = globalThis as unknown as { __pg?: postgres.Sql };

/** Longest a single query may take before its connection is presumed dead (see ./query-timeout.ts). */
export const QUERY_TIMEOUT_MS = 10_000;
/** Same for a whole transaction (several queries; no external calls run inside transactions). */
export const TRANSACTION_TIMEOUT_MS = 20_000;

/**
 * Drops a pool whose socket stopped answering: the next `db` access opens a fresh one, and calls still
 * pending on the old pool fail with a connection error (retried by `withDbRetry`).
 */
function resetClient(sql: postgres.Sql): void {
  if (globalForDb.__pg !== sql) return;
  globalForDb.__pg = undefined;
  instance = undefined;
  sql.end({ timeout: 0 }).catch(() => undefined);
}

/** Adds client-side time limits to `unsafe` (every Drizzle query) and `begin` (transactions). */
function withTimeouts(sql: postgres.Sql): postgres.Sql {
  const wrapped: postgres.Sql = new Proxy(sql, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      if (prop === "unsafe") {
        return (...args: unknown[]) =>
          limitQuery(value.apply(target, args) as PromiseLike<unknown>, QUERY_TIMEOUT_MS, () =>
            resetClient(wrapped),
          );
      }
      if (prop === "begin") {
        return (...args: unknown[]) =>
          limitPromise(value.apply(target, args) as Promise<unknown>, TRANSACTION_TIMEOUT_MS, () =>
            resetClient(wrapped),
          );
      }
      return value.bind(target);
    },
  });
  return wrapped;
}

function client(): postgres.Sql {
  if (!globalForDb.__pg) {
    // connect_timeout: fail fast (error page) instead of leaving pages on their loading skeleton
    // when the database is unreachable.
    // idle_timeout / max_lifetime: drop pooled sockets well before Supavisor or a NAT closes them, so a
    // reused (thawed) serverless instance is less likely to send its first query on a dead socket.
    // Sockets that die silently anyway are caught by the time limits (withTimeouts), and connection
    // errors and timeouts are retried once by `withDbRetry` (./retry.ts).
    globalForDb.__pg = withTimeouts(
      postgres(env().DATABASE_URL, {
        prepare: false,
        max: 5,
        idle_timeout: 15,
        max_lifetime: 60 * 10,
        connect_timeout: 10,
      }),
    );
  }
  return globalForDb.__pg;
}

function createDb() {
  return drizzle({ client: client(), schema, casing: "snake_case" });
}
export type Db = ReturnType<typeof createDb>;

let instance: Db | undefined;

/**
 * Lazily connected: importing this module never reads env or opens a connection, so
 * `next build` (Docker images, CI, forks) works without DATABASE_URL/APP_SECRET.
 */
export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    instance ??= createDb();
    const value = Reflect.get(instance, prop, instance) as unknown;
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(instance) : value;
  },
});
export { schema };
export { isTransientDbError, retryable, withDbRetry } from "./retry";
