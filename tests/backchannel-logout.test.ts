import { beforeAll, describe, expect, it } from "vitest";
import { generateKeyPair, SignJWT, type CryptoKey, type JWTHeaderParameters } from "jose";
import {
  BACKCHANNEL_LOGOUT_EVENT_URI,
  LogoutTokenError,
  verifyOidcLogoutToken,
} from "~/lib/server/oidc-backchannel-logout.server";
import { handleBackchannelLogoutRequest } from "~/lib/server/backchannel-logout.server";
import { BackendAuthError } from "~/lib/server/auth-backend.server";

const TEST_ISSUER = "https://auth.mtf.mom/realms/prod";
const TEST_CLIENT_ID = "app_JHQwKlsILxN1Y9hnZ6Rf";

describe("OIDC Back-Channel Logout 1.0", () => {
  let rsaPriv: CryptoKey;
  let rsaPub: CryptoKey;
  let ecPriv: CryptoKey;
  let ecPub: CryptoKey;

  beforeAll(async () => {
    const rsa = await generateKeyPair("RS256");
    rsaPriv = rsa.privateKey;
    rsaPub = rsa.publicKey;

    const ec = await generateKeyPair("ES256");
    ecPriv = ec.privateKey;
    ecPub = ec.publicKey;
  });

  async function signLogoutToken(
    claims: Record<string, unknown>,
    opts: {
      alg?: "RS256" | "ES256";
      key?: CryptoKey;
      typ?: string | null;
      iss?: string;
      aud?: string | string[];
      iat?: number;
      exp?: number | null;
    } = {},
  ) {
    const alg = opts.alg ?? "RS256";
    const key = opts.key ?? (alg === "ES256" ? ecPriv : rsaPriv);
    const now = Math.floor(Date.now() / 1000);
    const header: JWTHeaderParameters = { alg };
    if (opts.typ !== null) {
      header.typ = opts.typ ?? "logout+jwt";
    }
    const jwt = new SignJWT({
      events: { [BACKCHANNEL_LOGOUT_EVENT_URI]: {} },
      jti: "bcl-jti-12345",
      ...claims,
    })
      .setProtectedHeader(header)
      .setIssuer(opts.iss ?? TEST_ISSUER)
      .setAudience(opts.aud ?? TEST_CLIENT_ID)
      .setIssuedAt(opts.iat ?? now);
    if (opts.exp !== null) {
      jwt.setExpirationTime(opts.exp ?? now + 120);
    }
    return jwt.sign(key);
  }

  it("verifies a valid RS256 logout_token with both sub and sid", async () => {
    const token = await signLogoutToken({ sub: "oidc-user-42", sid: "kc-sess-99" });
    const res = await verifyOidcLogoutToken(token, {
      issuer: TEST_ISSUER,
      clientId: TEST_CLIENT_ID,
      key: rsaPub,
    });
    expect(res.issuer).toBe(TEST_ISSUER);
    expect(res.subject).toBe("oidc-user-42");
    expect(res.sid).toBe("kc-sess-99");
    expect(res.jti).toBe("bcl-jti-12345");
    expect(res.exp).toBeTypeOf("number");
  });

  it("verifies a valid ES256 logout_token with sub only and omitted exp/typ", async () => {
    const token = await signLogoutToken(
      { sub: "oidc-user-es" },
      { alg: "ES256", typ: null, exp: null },
    );
    const res = await verifyOidcLogoutToken(token, {
      issuer: TEST_ISSUER,
      clientId: TEST_CLIENT_ID,
      key: ecPub,
    });
    expect(res.subject).toBe("oidc-user-es");
    expect(res.sid).toBeNull();
    expect(res.exp).toBeNull();
  });

  it("verifies a valid logout_token with sid only and array aud", async () => {
    const token = await signLogoutToken(
      { sid: "kc-only-sid" },
      { aud: ["other-client", TEST_CLIENT_ID] },
    );
    const res = await verifyOidcLogoutToken(token, {
      issuer: TEST_ISSUER,
      clientId: TEST_CLIENT_ID,
      key: rsaPub,
    });
    expect(res.subject).toBeNull();
    expect(res.sid).toBe("kc-only-sid");
  });

  it("rejects logout_token containing a nonce claim (ID Token replay defense)", async () => {
    const token = await signLogoutToken({ sub: "u1", nonce: "abc123" });
    await expect(
      verifyOidcLogoutToken(token, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "forbidden_nonce", status: 400 });
  });

  it("rejects logout_token missing backchannel-logout event member", async () => {
    const token = await signLogoutToken({ sub: "u1", events: { "https://other.example/ev": {} } });
    await expect(
      verifyOidcLogoutToken(token, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "missing_events_claim", status: 400 });
  });

  it("rejects logout_token missing both sub and sid", async () => {
    const token = await signLogoutToken({});
    await expect(
      verifyOidcLogoutToken(token, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "missing_subject_or_sid", status: 400 });
  });

  it("rejects logout_token missing jti", async () => {
    const token = await signLogoutToken({ sub: "u1", jti: "" });
    await expect(
      verifyOidcLogoutToken(token, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "missing_jti", status: 400 });
  });

  it("rejects wrong issuer, wrong audience, expired token, and wrong typ", async () => {
    const wrongIss = await signLogoutToken({ sub: "u1" }, { iss: "https://evil.example/realms/prod" });
    await expect(
      verifyOidcLogoutToken(wrongIss, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "invalid_issuer", status: 400 });

    const wrongAud = await signLogoutToken({ sub: "u1" }, { aud: "wrong_client" });
    await expect(
      verifyOidcLogoutToken(wrongAud, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "invalid_audience", status: 400 });

    const now = Math.floor(Date.now() / 1000);
    const expired = await signLogoutToken({ sub: "u1" }, { iat: now - 600, exp: now - 300 });
    await expect(
      verifyOidcLogoutToken(expired, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "token_expired", status: 400 });

    const wrongTyp = await signLogoutToken({ sub: "u1" }, { typ: "at+jwt" });
    await expect(
      verifyOidcLogoutToken(wrongTyp, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "invalid_token_type", status: 400 });
  });

  it("rejects symmetric HS256 tokens", async () => {
    const secret = new TextEncoder().encode("super-secret-symmetric-key-for-test-only");
    const hsToken = await new SignJWT({
      sub: "u1",
      jti: "hs-jti",
      events: { [BACKCHANNEL_LOGOUT_EVENT_URI]: {} },
    })
      .setProtectedHeader({ alg: "HS256", typ: "logout+jwt" })
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_CLIENT_ID)
      .setIssuedAt()
      .sign(secret);

    await expect(
      verifyOidcLogoutToken(hsToken, { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub }),
    ).rejects.toMatchObject({ code: "unsupported_algorithm", status: 400 });
  });

  it("handles HTTP route contract (405, 400, 200, replay 400, backend 503)", async () => {
    const getRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", { method: "GET" }),
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toBe("POST");
    expect(getRes.headers.get("cache-control")).toBe("no-store");

    const jsonRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logout_token: "abc" }),
      }),
    );
    expect(jsonRes.status).toBe(400);
    expect(jsonRes.headers.get("cache-control")).toBe("no-store");

    const missingParamRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "foo=bar",
      }),
    );
    expect(missingParamRes.status).toBe(400);

    const validToken = await signLogoutToken({ sub: "kc-sub-7", sid: "kc-sid-7" });
    const captured: unknown[] = [];
    const okRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams({ logout_token: validToken }).toString(),
      }),
      {
        verifyOptions: { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub },
        revokeOnBackend: async (input) => {
          captured.push(input);
          return { revokedCount: 1 };
        },
      },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("no-store");
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      issuer: TEST_ISSUER,
      subject: "kc-sub-7",
      sid: "kc-sid-7",
      jti: "bcl-jti-12345",
    });

    const replayRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ logout_token: validToken }).toString(),
      }),
      {
        verifyOptions: { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub },
        revokeOnBackend: async () => {
          throw new BackendAuthError(400, "logout_token_replayed");
        },
      },
    );
    expect(replayRes.status).toBe(400);
    expect(await replayRes.json()).toMatchObject({ error: "logout_token_replayed" });

    const outageRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ logout_token: validToken }).toString(),
      }),
      {
        verifyOptions: { issuer: TEST_ISSUER, clientId: TEST_CLIENT_ID, key: rsaPub },
        revokeOnBackend: async () => {
          throw new BackendAuthError(500, "internal_error");
        },
      },
    );
    expect(outageRes.status).toBe(503);

    const jwksFailRes = await handleBackchannelLogoutRequest(
      new Request("https://island.example/api/auth/backchannel-logout", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ logout_token: validToken }).toString(),
      }),
      {
        verifyToken: async () => {
          throw new LogoutTokenError("jwks_unavailable", "JWKS down", 503);
        },
      },
    );
    expect(jwksFailRes.status).toBe(503);
  });
});
