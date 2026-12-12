import { businessErrorCodeFromDetail } from "~/lib/contracts/api-errors";

const messagesByCode = new Map<string, string>([
  ["unauthorized", "请先登录。"],
  ["missing_token", "请先登录。"],
  ["invalid_token", "登录状态已过期，请重新登录。"],
  ["token_revoked", "当前会话已注销，请重新登录。"],
  ["insufficient_scope", "当前账号没有执行此操作的权限。"],
  ["forbidden", "你没有权限执行此操作。"],
  ["invalid_origin", "请求来源无效，请刷新页面后重试。"],
  ["account_banned", "账号已暂停使用。"],
  ["account_deleted", "账号已删除。"],
  ["registration_closed", "目前暂未开放注册。"],
  ["sign_out_required", "要注销当前会话，请直接退出登录。"],
  ["invalid_user_id", "用户标识无效。"],
  ["invalid_session_id", "会话标识无效。"],
  ["userinfo_reauth_required", "请重新登录 MTF Auth 后再同步账号资料。"],
  ["userinfo_update_failed", "无法更新账号资料，请稍后重试。"],
  ["userinfo_rate_limited", "同步过于频繁，请稍后再试。"],
  ["userinfo_unavailable", "暂时无法从 MTF Auth 同步账号资料，请稍后重试。"],
  ["not_found", "找不到请求的内容。"],
  ["method_not_allowed", "不支持此请求方式。"],
  ["invalid_request", "请求无效，请检查后重试。"],
  ["invalid_json", "提交的数据格式有误，请检查后重试。"],
  ["request_too_large", "提交的内容过大，请缩小后重试。"],
  ["internal_error", "服务器出错了，请稍后重试。"],
  ["backend_unavailable", "服务暂时不可用，请稍后重试。"],
  ["network_error", "网络连接失败，请检查网络后重试。"],
  ["rate_limited", "操作过于频繁，请稍后再试。"],
  ["already_exists", "该内容已存在。"],
  ["conflict", "内容已发生变化，请刷新后重试。"],
  ["invalid_profile", "个人资料填写有误，请检查后重试。"],
  ["banned_content", "提交的内容违反社区规则，请修改后重试。"],
  ["insufficient_coins", "鱼板币余额不足。"],
  ["already_checked_in", "今天已经签到过了。"],
  ["contact_quota_exceeded", "今天查看联系方式的次数已用完。"],
  ["validation_error", "请检查填写的内容。"],
  ["required", "请填写此项。"],
  ["invalid_format", "请检查填写格式。"],
  ["invalid_length", "内容长度不符合要求。"],
  ["too_long", "填写的内容过长。"],
  ["invalid_enum", "请选择有效的选项。"],
]);

// 旧接口只有原文，账号同步接口也可能对多种错误返回同一条消息。
const codesByDetail = new Map<string, string>([
  ["Could not update account information.", "userinfo_update_failed"],
  ["Invalid or expired authentication token", "invalid_token"],
  ["Authentication session has been revoked", "token_revoked"],
  ["Token does not include the required scope", "insufficient_scope"],
]);

export function apiErrorMessage(code: string, detail: string, retryAfterMs: number | null = null): string {
  const text = detail.trim();
  // 保留后端给出的具体中文说明，例如题目过期、字段长度限制。
  if (/\p{Script=Han}/u.test(text)) return text;
  if (code === "userinfo_rate_limited" && retryAfterMs !== null && retryAfterMs > 0) {
    return `同步过于频繁，请在 ${Math.ceil(retryAfterMs / 1000)} 秒后重试。`;
  }
  return messagesByCode.get(code)
    ?? messagesByCode.get(codesByDetail.get(text) ?? businessErrorCodeFromDetail(text) ?? "")
    ?? "请求失败，请稍后重试。";
}
