// 仅复用测试账号经 MTF Auth 登录本站后取得的会话，不创建身份或改写角色。
export async function mtfSession(base, key = "MTF_E2E_SESSION") {
  const origin = new URL(base);
  if (!["localhost", "127.0.0.1"].includes(origin.hostname)) {
    throw new Error("仅允许在本机开发站复用测试会话");
  }
  const name = origin.protocol === "https:" ? "__Secure-authjs.session-token" : "authjs.session-token";
  const value = process.env[key];
  if (!value) throw new Error(`缺少 ${key} 对应的 MTF Auth 测试会话`);
  const cookie = `${name}=${value}`;
  const response = await fetch(new URL("/api/auth/session", origin), {
    headers: { Cookie: cookie },
    redirect: "error",
  });
  if (!response.ok) throw new Error(`读取测试会话失败 (HTTP ${response.status})`);
  const session = await response.json();
  if (!session?.accessToken) throw new Error(`${key} 对应的测试会话已失效`);
  if (key === "MTF_E2E_ADMIN_SESSION" && !session.is_admin) {
    throw new Error("测试账号缺少管理权限");
  }
  return { name, value, cookie, userId: session.user.user_id, token: session.accessToken };
}
