import { afterEach, describe, expect, it, vi } from "vitest";
import { parseApiError } from "~/lib/api-error";
import { backendRequest } from "~/lib/client/api";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { authErrorResponse, detailErrorResponse } from "~/lib/contracts/api-errors";

const syncMessage = "Could not update account information.";

describe("Chinese API error messages", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [409, "userinfo_reauth_required", "请重新登录 MTF Auth 后再同步账号资料。"],
    [503, "userinfo_unavailable", "暂时无法从 MTF Auth 同步账号资料，请稍后重试。"],
    [401, "invalid_token", "登录状态已过期，请重新登录。"],
    [400, "unknown", "无法更新账号资料，请稍后重试。"],
  ] as const)("maps account sync %i by code before the shared message", async (status, code, message) => {
    const fetch = vi.fn(async () => Response.json(authErrorResponse(status, code, syncMessage), { status }));
    vi.stubGlobal("fetch", fetch);
    await expect(backendRequest("auth/userinfo/refresh", {
      method: "POST", authenticated: false, body: {},
    })).rejects.toMatchObject({ status, code, detail: syncMessage, message });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses the retry interval and rounds up partial seconds", async () => {
    const body = { ...authErrorResponse(429, "userinfo_rate_limited", syncMessage), retry_after_ms: 1201 };
    const error = await parseApiError(Response.json(body, { status: 429 }));
    expect(error.message).toBe("同步过于频繁，请在 2 秒后重试。");
    const headers = { "Retry-After": "5" };
    const limited = await parseApiError(Response.json(body, { status: 429, headers }));
    expect(limited.message).toBe("同步过于频繁，请在 5 秒后重试。");
  });

  it("localizes field errors while retaining the field names and specific Chinese details", async () => {
    const response = Response.json({
      error: { code: "validation_error", message: "Invalid fields", param: "bio", type: "invalid_request_error" },
      errors: [
        { field: "bio", location: "body.bio", code: "too_long", message: "Too long" },
        { field: "title", location: "body.title", code: "required", message: "请填写标题" },
      ],
    }, { status: 422 });
    const error = await parseApiError(response);
    expect(error).toMatchObject({
      message: "填写的内容过长。", status: 422, param: "bio", type: "invalid_request_error",
      fieldErrors: [
        { field: "bio", code: "too_long", message: "填写的内容过长。" },
        { field: "title", code: "required", message: "请填写标题" },
      ],
    });
  });

  it.each([
    [{ detail: "The requested resource was not found." }, "找不到请求的内容。"],
    [{ error: { message: syncMessage } }, "无法更新账号资料，请稍后重试。"],
    [{ error: { code: "invalid_request", message: "题目已更新，请重新抽一组" } }, "题目已更新，请重新抽一组"],
    [{ error: { code: "new_error", message: "Unhandled failure" } }, "请求失败，请稍后重试。"],
    [detailErrorResponse("insufficient_coins"), "鱼板币余额不足。"],
  ] as const)("translates structured or legacy errors %j", async (body, expected) => {
    const error = await parseApiError(Response.json(body, { status: 400 }));
    expect(error.message).toBe(expected);
  });

  it("returns a Chinese error page response for failed server loads", async () => {
    vi.stubGlobal("fetch", async () => Response.json(detailErrorResponse("forbidden"), { status: 403 }));
    const response = await backendServerGet("profiles/me").catch((error: Response) => error);
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(403);
    expect(await (response as Response).text()).toBe("你没有权限执行此操作。");
  });

  it("shows a Chinese network error and leaves cancellations alone", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")));
    const request = () => backendRequest("site/config", { authenticated: false });
    await expect(request()).rejects.toMatchObject({ message: "网络连接失败，请检查网络后重试。" });
    await expect(request()).rejects.toMatchObject({ name: "AbortError" });
  });
});
