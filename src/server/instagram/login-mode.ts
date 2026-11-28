import "server-only";
import { z } from "zod";

/**
 * Which Meta login the app uses.
 *
 * - `instagram` (default): Instagram API with Instagram Login (`graph.instagram.com`, `/me/...`).
 * - `unified`: Meta apps created in 2026 no longer offer Instagram Login; their dashboard shows
 *   "API setup with Unified login" (Facebook Login for Business with a configuration id). Tokens
 *   are system-user tokens that work on `graph.facebook.com`, where `/me` is the system user, so
 *   account paths use the Instagram account id instead. Enabled by setting `META_LOGIN_CONFIG_ID`.
 *
 * Read straight from `process.env` (not `env()`) so pure modules and their tests don't need the
 * full server environment.
 */
const numericId = z.string().regex(/^\d+$/);

function optionalId(raw: string | undefined): string | null {
  const parsed = numericId.safeParse(raw?.trim());
  return parsed.success ? parsed.data : null;
}

/** Facebook Login for Business configuration id, or null in Instagram Login mode. */
export function loginConfigId(): string | null {
  return optionalId(process.env.META_LOGIN_CONFIG_ID);
}

export function isUnifiedLogin(): boolean {
  return loginConfigId() !== null;
}

/** Optional override for the Instagram account id when it can't be read from the token. */
export function instagramAccountIdOverride(): string | null {
  return optionalId(process.env.INSTAGRAM_ACCOUNT_ID);
}

/**
 * The Instagram account a Unified-login token was granted for: `debug_token` lists it in
 * `granular_scopes[].target_ids` of the Instagram permissions.
 */
export function instagramIdFromScopes(
  scopes: readonly { scope: string; target_ids?: readonly string[] }[] | undefined,
): string | null {
  for (const name of ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"]) {
    const id = scopes?.find((s) => s.scope === name)?.target_ids?.[0];
    if (id) return id;
  }
  return null;
}

/** `/me<suffix>` (Instagram Login) or `/<igUserId><suffix>` (Unified login). */
export function accountPath(igUserId: string, suffix = ""): string {
  return isUnifiedLogin() ? `/${encodeURIComponent(igUserId)}${suffix}` : `/me${suffix}`;
}
