import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FB_GRAPH_BASE_URL, GRAPH_BASE_URL } from "./constants";
import { graphRequest } from "./graph";
import {
  accountPath,
  instagramAccountIdOverride,
  instagramIdFromScopes,
  isUnifiedLogin,
  loginConfigId,
} from "./login-mode";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("login mode", () => {
  it("defaults to Instagram Login", () => {
    vi.stubEnv("META_LOGIN_CONFIG_ID", "");
    expect(loginConfigId()).toBeNull();
    expect(isUnifiedLogin()).toBe(false);
    expect(accountPath("17841400000000000", "/media")).toBe("/me/media");
  });

  it("switches to Unified login with a numeric config id", () => {
    vi.stubEnv("META_LOGIN_CONFIG_ID", " 1134917885814376 ");
    expect(loginConfigId()).toBe("1134917885814376");
    expect(accountPath("17841400000000000", "/subscribed_apps")).toBe("/17841400000000000/subscribed_apps");
    expect(accountPath("17841400000000000")).toBe("/17841400000000000");
  });

  it("ignores non-numeric ids", () => {
    vi.stubEnv("META_LOGIN_CONFIG_ID", "abc");
    vi.stubEnv("INSTAGRAM_ACCOUNT_ID", "12x");
    expect(isUnifiedLogin()).toBe(false);
    expect(instagramAccountIdOverride()).toBeNull();
  });

  it("sends Graph requests to graph.facebook.com in Unified login", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const schema = z.object({ id: z.string() });

    vi.stubEnv("META_LOGIN_CONFIG_ID", "");
    await graphRequest({ path: "/me", accessToken: "T", schema });
    vi.stubEnv("META_LOGIN_CONFIG_ID", "123");
    await graphRequest({ path: "/1784/media", accessToken: "T", schema });

    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls[0]).toBe(`${GRAPH_BASE_URL}/me?access_token=T`);
    expect(urls[1]).toBe(`${FB_GRAPH_BASE_URL}/1784/media?access_token=T`);
  });
});

describe("instagramIdFromScopes", () => {
  it("reads the Instagram account from granular scopes", () => {
    expect(
      instagramIdFromScopes([
        { scope: "public_profile" },
        { scope: "instagram_basic", target_ids: ["17841400000000001"] },
      ]),
    ).toBe("17841400000000001");
  });

  it("falls back to the messaging/comment scopes", () => {
    expect(instagramIdFromScopes([{ scope: "instagram_manage_messages", target_ids: ["9"] }])).toBe("9");
  });

  it("returns null when no Instagram account was granted", () => {
    expect(instagramIdFromScopes([{ scope: "instagram_basic", target_ids: [] }])).toBeNull();
    expect(instagramIdFromScopes(undefined)).toBeNull();
  });
});
