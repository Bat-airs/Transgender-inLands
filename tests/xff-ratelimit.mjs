// X-Forwarded-For 伪造防护验证：发码接口的「同 IP 20 次/小时」不能被客户端头绕过。
//   node tests/xff-ratelimit.mjs
// 预期：每次都带不同伪造 XFF，但请求仍落在同一个真实 IP 桶里，最多 20 次后返回 429。
const BASE = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
const MAX_REQUESTS = 30;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sendCode(email, spoofedIp) {
  const res = await fetch(`${BASE}/backend-api/auth/email/send-code`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": spoofedIp,
      "X-Real-IP": spoofedIp,
    },
    body: JSON.stringify({ email }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const unique = Date.now().toString(36);
let firstLimited = null;
let allowed = 0;

for (let i = 0; i < MAX_REQUESTS; i++) {
  const email = `xff_${unique}_${i}@inlands.local`;
  // 每次换一个公网 IP 段，模拟攻击者轮换伪造头
  const spoofed = `203.0.113.${(i % 250) + 1}`;
  const r = await sendCode(email, spoofed);
  if (r.status === 200) {
    allowed++;
  } else {
    firstLimited = { index: i, status: r.status, body: r.body };
    break;
  }
  await sleep(40);
}

if (!firstLimited) {
  console.error(`✗ ${MAX_REQUESTS} 次请求全部被放行：伪造 XFF 成功绕过 IP 限流`);
  process.exit(1);
}

const code = firstLimited.body?.error?.code ?? "";
if (firstLimited.status !== 429 || code !== "code_rate_limited") {
  console.error(
    `✗ 预期第 ${allowed + 1} 次返回 429 code_rate_limited，实际 ${firstLimited.status} ${code}`,
  );
  process.exit(1);
}

if (allowed > 25) {
  console.error(`✗ 限流窗口内放行 ${allowed} 次，超过预期（20 次/小时 + 容差）`);
  process.exit(1);
}

console.log(
  `✓ 伪造 XFF 无效：第 ${allowed + 1} 次请求（不同伪造 IP）仍命中同一真实 IP 限流，返回 429 code_rate_limited`,
);
console.log(`✓ 共放行 ${allowed} 次，未超过 20 次/小时 + 容差`);
