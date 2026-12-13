import { randomUUID } from "node:crypto";
import { Auth } from "@auth/core";
import { encode } from "@auth/core/jwt";
import { createProjectIdentifier, verifyProjectApiAccessTokenDetailed } from "~/lib/server/project-api-token.server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAuthConfig, getServerSession, handleAuthRequest, readAppSession } from "~/lib/server/auth.server";
import { MTF_AUTH_ISSUER } from "~/lib/server/mtf-auth.server";
import { classifyBackendRoute } from "~/routes/backend-api.$";

const devClient = "app_T9DdP4daOW0VbgzDfnQ2";

function cookies(response: Response) {
  return response.headers.getSetCookie().map((header) => header.split(";")[0]).join("; ");
}

describe("MTF Auth only", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", randomUUID());
    vi.stubEnv("MTF_AUTH_CLIENT_ID", "production-client");
    vi.stubEnv("MTF_AUTH_CLIENT_SECRET", randomUUID());
    vi.stubEnv("MTF_AUTH_ISSUER", "https://other.invalid");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps the production client and registers only MTF Auth", () => {
    vi.stubEnv("DEV_MODE", "0");
    vi.stubEnv("NODE_ENV", "production");
    const { providers } = buildAuthConfig();
    expect(providers).toHaveLength(1);
    const [provider] = providers;
    if (typeof provider === "function" || provider.type !== "oidc") throw new Error("Expected OIDC");
    expect(provider.id).toBe("mtf");
    expect(provider.issuer).toBe(MTF_AUTH_ISSUER);
    expect(provider.clientId).toBe("production-client");
    expect(provider.clientSecret === process.env.MTF_AUTH_CLIENT_SECRET).toBe(true);
    expect(provider.client?.token_endpoint_auth_method).toBe("client_secret_basic");
  });

  it("does not route email sign-in requests to the backend", () => {
    for (const path of ["auth/email/send-code", "auth/email/consume", "native/email/login"]) {
      expect(classifyBackendRoute(path.split("/"), "POST")).toBeNull();
    }
  });

  it.each(["eligible", "pending", "rejected"])("restricts %s sessions to the suspension page", async (status) => {
    const sub = createProjectIdentifier("user");
    const sid = createProjectIdentifier("sess");
    const salt = "authjs.session-token";
    const value = await encode({
      secret: process.env.AUTH_SECRET!,
      salt,
      token: { sub, session_id: sid, is_admin: true, roles: ["admin"] },
    });
    vi.stubGlobal("fetch", async () => Response.json({
      user_id: sub, session_id: sid, appeal_status: status,
    }));
    const request = new Request("http://localhost:8787/account", {
      headers: { Cookie: `${salt}=${value}` },
    });
    const session = await readAppSession(request);
    expect(session?.appeal_status).toBe(status);
    expect(session?.is_admin).toBeUndefined();
    expect(session?.roles).toEqual([]);
    const bearer = `Bearer ${session?.accessToken}`;
    const route = classifyBackendRoute(["suspension", "appeal"], "POST");
    expect(route?.scope).toBe("appeals:write");
    expect(classifyBackendRoute(["suspension", "appeal"], "GET")).toBeNull();
    expect((await verifyProjectApiAccessTokenDetailed(bearer, "appeals:write")).ok).toBe(true);
    for (const scope of ["profiles:read", "tickets:write", "admin:write"]) {
      expect((await verifyProjectApiAccessTokenDetailed(bearer, scope)).ok).toBe(false);
    }
    const location = await getServerSession(request).then(
      () => null, (res: Response) => res.headers.get("Location"),
    );
    expect(location).toBe("/suspended");
  });

  it.each([
    ["http://127.0.0.1:42117", "1", "production"],
    ["http://localhost:54431", "0", "development"],
  ])("exchanges the authorization code without a client secret for %s", async (base, mode, env) => {
    vi.stubEnv("DEV_MODE", mode);
    vi.stubEnv("NODE_ENV", env);
    const callback = base + "/api/auth/callback/mtf";
    const results: boolean[] = [];
    vi.stubGlobal("fetch", async (url: URL | string, init: RequestInit) => {
      const endpoint = String(url);
      if (endpoint === MTF_AUTH_ISSUER + "/.well-known/openid-configuration") {
        return Response.json({
          issuer: MTF_AUTH_ISSUER,
          authorization_endpoint: MTF_AUTH_ISSUER + "/authorize",
          token_endpoint: MTF_AUTH_ISSUER + "/token",
          userinfo_endpoint: MTF_AUTH_ISSUER + "/userinfo",
          code_challenge_methods_supported: ["S256"],
        });
      }
      if (endpoint !== MTF_AUTH_ISSUER + "/token") throw new Error("Unexpected endpoint");
      const form = new URLSearchParams(String(init.body));
      results.push(
        form.get("grant_type") === "authorization_code" &&
        form.get("client_id") === devClient &&
        form.get("redirect_uri") === callback &&
        form.has("code_verifier") &&
        !form.has("client_secret") &&
        !new Headers(init.headers).has("authorization"),
      );
      // Stop at the exchange boundary. No external identity or session is created.
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    });

    const csrf = await handleAuthRequest(new Request(base + "/api/auth/csrf"));
    const { csrfToken } = await csrf.json();
    const signIn = await handleAuthRequest(new Request(
      base + "/api/auth/signin/mtf?client_id=other&redirect_uri=https://other.invalid&kc_idp_hint=other",
      {
        method: "POST",
        headers: { Cookie: cookies(csrf) },
        body: new URLSearchParams({ csrfToken, callbackUrl: "/account" }),
      },
    ));
    const authorize = new URL(signIn.headers.get("location")!);
    expect(authorize.origin + authorize.pathname).toBe(MTF_AUTH_ISSUER + "/authorize");
    expect(authorize.searchParams.get("client_id")).toBe(devClient);
    expect(authorize.searchParams.get("redirect_uri")).toBe(callback);
    expect(authorize.searchParams.has("kc_idp_hint")).toBe(false);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const params = new URLSearchParams({
      code: randomUUID(),
      state: authorize.searchParams.get("state")!,
    });
    const config = buildAuthConfig();
    await Auth(new Request(callback + "?" + params, {
      headers: { Cookie: cookies(signIn) },
    }), { ...config, logger: { error: () => {} } });
    expect(results).toEqual([true]);
  });
});
