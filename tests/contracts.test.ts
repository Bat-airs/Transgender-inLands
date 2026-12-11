import { describe, expect, it, vi, beforeEach } from "vitest";
import { isProjectIdentifier } from "~/lib/contracts/identifiers";
import {
  authErrorResponse,
  authorizationFailureResponse,
  businessErrorCodeFromDetail,
  detailErrorResponse,
} from "~/lib/contracts/api-errors";
import {
  createProjectIdentifier,
  issueProjectApiAccessToken,
  verifyProjectApiAccessTokenDetailed,
} from "~/lib/server/project-api-token.server";
import { classifyBackendRoute } from "~/routes/backend-api.$";
import {
  backendRequest,
  clearClientAccessToken,
  setClientAccessToken,
} from "~/lib/client/api";
import { getProductSkeletonVariant } from "~/components/ProductPageSkeleton";
import { parseSSEBuffer } from "~/lib/client/sse";
import { buildDraftSnapshot, normalizePostTags } from "~/lib/posts-shared";
import { hasOidcClientRole } from "~/lib/server/auth.server";
import { createWorkspaceTheme } from "~/lib/theme/create-theme";
import {
  COLOR_THEMES,
  GEOMETRIES,
  SKINS,
  STYLE_COMBOS,
  SURFACES,
  resolveColorTheme,
} from "~/lib/theme/presets";

describe("Prefix Registry & Public Identifiers", () => {
  it("accepts registered prefix identifiers and rejects malformed ones", () => {
    const uid = createProjectIdentifier("user");
    const sid = createProjectIdentifier("sess");
    expect(isProjectIdentifier(uid, "user")).toBe(true);
    expect(isProjectIdentifier(uid, "sess")).toBe(false);
    expect(isProjectIdentifier(sid, "sess")).toBe(true);

    for (const bad of [
      "12345",
      "550e8400-e29b-41d4-a716-446655440000",
      "user_short",
      "unknown_0123456789abcdef",
      `${uid}\n`,
      ` ${uid}`,
    ]) {
      expect(isProjectIdentifier(bad, "user")).toBe(false);
    }
  });
});

describe("Dual Error Response Contract", () => {
  it("matches AGENT.md error structures", () => {
    const missing = authorizationFailureResponse("missing_token");
    expect(missing).toEqual({ status: 401, body: { detail: "Unauthorized" } });

    const invalid = authorizationFailureResponse("invalid_token");
    expect(invalid.status).toBe(401);
    expect(invalid.body).toEqual(
      authErrorResponse(401, "invalid_token", "Invalid or expired authentication token"),
    );

    const detail = detailErrorResponse("not_found");
    expect(detail).toEqual({ detail: "The requested resource was not found." });
    expect(businessErrorCodeFromDetail(detail.detail)).toBe("not_found");
  });
});

describe("Project HS256 JWT & Route Classifier", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = "test-secret-with-more-than-32-characters-12345";
    process.env.MTF_AUTH_ISSUER = "https://auth.mtf.mom/realms/prod";
    process.env.APP_URL = "http://127.0.0.1:3000";
  });

  it("issues and verifies scoped access tokens", async () => {
    const uid = createProjectIdentifier("user");
    const sid = createProjectIdentifier("sess");
    const token = await issueProjectApiAccessToken(uid, sid, "profiles:read profiles:write");

    const ok = await verifyProjectApiAccessTokenDetailed(`Bearer ${token}`, "profiles:write");
    expect(ok).toEqual({ ok: true, principal: { userId: uid, sessionId: sid } });

    const noScope = await verifyProjectApiAccessTokenDetailed(`Bearer ${token}`, "chat:write");
    expect(noScope).toEqual({ ok: false, reason: "insufficient_scope" });
  });

  it("enforces RESTful allowlist and prefix checks on /backend-api/*", () => {
    const uid = createProjectIdentifier("user");
    const sid = createProjectIdentifier("sess");
    expect(classifyBackendRoute(["profiles", uid], "GET")).toEqual({
      scope: null,
      optionalScope: "profiles:read",
      path: `profiles/${uid}`,
    });
    expect(classifyBackendRoute(["profiles", "12345"], "GET")).toBeNull();
    expect(classifyBackendRoute(["auth", "sessions", sid], "DELETE")).toEqual({
      scope: "sessions:write",
      path: `auth/sessions/${sid}`,
    });
    expect(classifyBackendRoute(["auth", "sessions", uid], "DELETE")).toBeNull();
    expect(classifyBackendRoute(["..", "etc", "passwd"], "GET")).toBeNull();

    const pid = createProjectIdentifier("post");
    const cid = createProjectIdentifier("cmt");
    const fid = createProjectIdentifier("file");
    const tid = createProjectIdentifier("tag");
    expect(isProjectIdentifier(cid, "cmt")).toBe(true);
    expect(isProjectIdentifier(tid, "tag")).toBe(true);

    expect(classifyBackendRoute(["tags"], "GET")).toEqual({
      scope: null,
      path: "tags",
    });
    expect(classifyBackendRoute(["files"], "POST")).toEqual({
      scope: "posts:write",
      path: "files",
      binaryUpload: true,
      maxBodyBytes: 6_000_000,
    });
    expect(classifyBackendRoute(["files", fid], "GET")).toEqual({
      scope: null,
      path: `files/${fid}`,
      binaryResponse: true,
    });
    expect(classifyBackendRoute(["files", "not-a-file"], "GET")).toBeNull();
    expect(classifyBackendRoute(["posts", "drafts"], "GET")).toEqual({
      scope: "posts:read",
      path: "posts/drafts",
    });
    expect(classifyBackendRoute(["posts", pid], "GET")).toEqual({
      scope: null,
      optionalScope: "posts:read",
      path: `posts/${pid}`,
    });
    expect(classifyBackendRoute(["posts", pid, "not-interested"], "POST")).toEqual({
      scope: "posts:write",
      path: `posts/${pid}/not-interested`,
    });
    expect(classifyBackendRoute(["posts", pid, "comments"], "GET")).toEqual({
      scope: null,
      optionalScope: "posts:read",
      path: `posts/${pid}/comments`,
    });
    expect(classifyBackendRoute(["posts", pid, "comments"], "POST")).toEqual({
      scope: "posts:write",
      path: `posts/${pid}/comments`,
    });
    expect(classifyBackendRoute(["posts", pid, "comments", cid], "DELETE")).toEqual({
      scope: "posts:write",
      path: `posts/${pid}/comments/${cid}`,
    });
    expect(classifyBackendRoute(["reports"], "POST")).toEqual({
      scope: "social:write",
      path: "reports",
    });

    const convId = createProjectIdentifier("conv");
    expect(classifyBackendRoute(["chat", "conversations"], "POST")).toEqual({
      scope: "chat:write",
      path: "chat/conversations",
    });
    expect(classifyBackendRoute(["chat", "conversations", convId, "messages"], "GET")).toEqual({
      scope: "chat:read",
      path: `chat/conversations/${convId}/messages`,
    });
    expect(classifyBackendRoute(["chat", "conversations", convId, "messages"], "POST")).toEqual({
      scope: "chat:write",
      path: `chat/conversations/${convId}/messages`,
    });
    expect(classifyBackendRoute(["chat", "events"], "GET")).toEqual({
      scope: "chat:read",
      path: "chat/events",
      sseStream: true,
    });
    expect(classifyBackendRoute(["admin", "overview"], "GET")).toEqual({
      scope: "admin:read",
      path: "admin/overview",
    });
    expect(classifyBackendRoute(["admin", "users", uid], "PATCH")).toEqual({
      scope: "admin:write",
      path: `admin/users/${uid}`,
    });
    expect(classifyBackendRoute(["admin", "config"], "PUT")).toEqual({
      scope: "admin:write",
      path: "admin/config",
    });
  });
});

describe("Client /backend-api auto-refresh via /api/auth/session", () => {
  it("refreshes expired token once via /api/auth/session and retries", async () => {
    clearClientAccessToken();
    const uid = createProjectIdentifier("user");
    const sid = createProjectIdentifier("sess");
    setClientAccessToken("old.expired.token", { userId: uid, sessionId: sid });

    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url === "/backend-api/coins" && calls.filter((c) => c === url).length === 1) {
        return new Response(
          JSON.stringify(authErrorResponse(401, "invalid_token", "expired")),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/auth/session") {
        return new Response(
          JSON.stringify({
            user: {
              name: "Luminet",
              email: "int@luminet.cn",
              user_id: uid,
              displayName: "Luminet",
              avatar: null,
            },
            expires: "2027-01-09T13:38:56.548Z",
            session_id: sid,
            profile_version: 1,
            accessToken: "new.refreshed.token",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/backend-api/coins") {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(
          "Bearer new.refreshed.token",
        );
        return new Response(JSON.stringify({ balance: 12 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("unexpected", { status: 500 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      const data = await backendRequest<{ balance: number }>("coins");
      expect(data.balance).toBe(12);
      expect(calls).toEqual(["/backend-api/coins", "/api/auth/session", "/backend-api/coins"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("ProductPageSkeleton route-family resolver", () => {
  it("maps each route family to its matching Skeleton geometry", () => {
    expect(getProductSkeletonVariant("/")).toBe("directory");
    expect(getProductSkeletonVariant("/memorial")).toBe("directory");
    expect(getProductSkeletonVariant("/feed")).toBe("feed");
    expect(getProductSkeletonVariant("/feed/post_0123456789abcdef")).toBe("postDetail");
    expect(getProductSkeletonVariant("/gate")).toBe("quiz");
    expect(getProductSkeletonVariant("/account")).toBe("form");
    expect(getProductSkeletonVariant("/login")).toBe("form");
    expect(getProductSkeletonVariant("/u/user_0123456789abcdef")).toBe("detail");
  });
});

describe("SSE buffer parser", () => {
  it("parses complete events, ignores heartbeat comments, and preserves partial tail", () => {
    const chunk =
      ': keepalive\n\nevent: ready\ndata: {"connected":true}\n\nevent: message.created\ndata: {"msg_id":"msg_1"}\n\nevent: message.created\ndata: {"partial":';
    const { events, rest } = parseSSEBuffer(chunk);
    expect(events).toEqual([
      { event: "ready", data: '{"connected":true}' },
      { event: "message.created", data: '{"msg_id":"msg_1"}' },
    ]);
    expect(rest).toBe('event: message.created\ndata: {"partial":');
  });
});

describe("Draft autosave snapshot & tag normalization", () => {
  it("detects unchanged snapshots accurately and normalizes tags", () => {
    expect(normalizePostTags([" #HRT ", "hrt", "日常", "", "A", "B", "C", "D"])).toEqual([
      "HRT",
      "日常",
      "A",
      "B",
      "C",
    ]);
    const a = buildDraftSnapshot({
      board: "chat",
      title: "  标题 ",
      body: "正文\n",
      tags: ["#标签1"],
      imageIds: ["file_1"],
    });
    const b = buildDraftSnapshot({
      board: "chat",
      title: "标题",
      body: "正文",
      tags: ["标签1"],
      imageIds: ["file_1"],
    });
    const c = buildDraftSnapshot({
      board: "chat",
      title: "标题改了",
      body: "正文",
      tags: ["标签1"],
      imageIds: ["file_1"],
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("OIDC client admin role extraction", () => {
  it("matches inlands-admin strictly under app_JHQwKlsILxN1Y9hnZ6Rf", () => {
    const clientId = "app_JHQwKlsILxN1Y9hnZ6Rf";
    const okClaims = {
      resource_access: {
        [clientId]: { roles: ["member", "inlands-admin"] },
      },
    };
    const wrongClient = {
      resource_access: {
        other_client: { roles: ["inlands-admin"] },
      },
    };
    const wrongRole = {
      resource_access: {
        [clientId]: { roles: ["member"] },
      },
    };
    expect(hasOidcClientRole([okClaims], clientId, "inlands-admin")).toBe(true);
    expect(hasOidcClientRole([wrongClient], clientId, "inlands-admin")).toBe(false);
    expect(hasOidcClientRole([wrongRole], clientId, "inlands-admin")).toBe(false);
    expect(hasOidcClientRole([null, undefined, {}], clientId, "inlands-admin")).toBe(false);
  });
});

describe("MUI Theme System (per-theme radius + composable surface x geometry)", () => {
  it("builds valid MUI themes for every legacy color palette, skin, and new combo preset", () => {
    expect(COLOR_THEMES).toHaveLength(20);
    expect(SKINS).toHaveLength(9);
    expect(SURFACES).toHaveLength(6);
    expect(GEOMETRIES).toHaveLength(5);
    expect(STYLE_COMBOS).toHaveLength(6);

    expect(resolveColorTheme("auto", false).id).toBe("github-light");
    expect(resolveColorTheme("auto", true).id).toBe("github-dark");

    // 不同主题拥有各自不同的默认圆角
    const hcTheme = createWorkspaceTheme({ colorThemeId: "high-contrast", geometry: "theme" });
    const ghTheme = createWorkspaceTheme({ colorThemeId: "github-light", geometry: "theme" });
    const mtfTheme = createWorkspaceTheme({ colorThemeId: "mtf", geometry: "theme" });
    expect(hcTheme.shape.borderRadius).toBe(4);
    expect(ghTheme.shape.borderRadius).toBe(8);
    expect(mtfTheme.shape.borderRadius).toBe(16);

    // 兼容全部 20 套配色 × 9 套原版快捷外观
    for (const color of COLOR_THEMES) {
      for (const skin of SKINS) {
        const theme = createWorkspaceTheme({
          colorThemeId: color.id,
          skin: skin.id,
        });
        expect(theme.palette.mode).toBe(color.mode);
        expect(theme.palette.primary.main).toBe(color.accent);
        expect(theme.inlands.tokens.id).toBe(color.id);
        if (skin.id === "brutal") expect(theme.shape.borderRadius).toBe(0);
        if (skin.id === "flat") expect(theme.shape.borderRadius).toBe(4);
        if (skin.id === "calm") expect(theme.shape.borderRadius).toBe(16);
        if (skin.id === "liquid") expect(theme.shape.borderRadius).toBe(20);
      }
    }

    // 新增 Flat / Calm / Liquid × 高透镜面 / 亚克力 6 种搭配
    for (const combo of STYLE_COMBOS) {
      const theme = createWorkspaceTheme({
        colorThemeId: "mtf-night",
        surface: combo.surface,
        geometry: combo.geometry,
      });
      expect(theme.inlands.isGlass).toBe(true);
      expect(theme.inlands.surface).toBe(combo.surface);
      expect(theme.inlands.geometry).toBe(combo.geometry);
      if (combo.geometry === "flat") expect(theme.shape.borderRadius).toBe(4);
      if (combo.geometry === "calm") expect(theme.shape.borderRadius).toBe(16);
      if (combo.geometry === "liquid") expect(theme.shape.borderRadius).toBe(20);
    }

    const previewTheme = createWorkspaceTheme({
      colorThemeId: "mtf-night",
      surface: "specular",
      geometry: "liquid",
      previewOnly: true,
    });
    expect(previewTheme.palette.mode).toBe("dark");
    expect(previewTheme.components?.MuiCssBaseline).toBeUndefined();
  });
});
