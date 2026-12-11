// TOTP（RFC 6238）：6 位、30 秒、SHA-1，兼容主流验证器。
// 密钥只存 D1 的 user_totp，只在绑定时回给前端一次。

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  const out = [];
  let bits = 0, value = 0;
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return new Uint8Array(out);
}

export function generateSecret(bytes = 20) {
  return base32Encode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function totpUri(secret, label, issuer) {
  const name = encodeURIComponent(`${issuer}:${label}`);
  return `otpauth://totp/${name}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export const TOTP_PERIOD = 30;

export function currentStep(period = TOTP_PERIOD) {
  return Math.floor(Date.now() / 1000 / period);
}

async function hmac(secretBytes, msgBytes) {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, msgBytes));
}

export async function totpCode(secret, step, digits = 6) {
  const secretBytes = typeof secret === 'string' ? base32Decode(secret) : secret;
  const buf = new Uint8Array(8);
  let s = step;
  for (let i = 7; i >= 0; i--) { buf[i] = s & 0xff; s = Math.floor(s / 256); }
  const mac = await hmac(secretBytes, buf);
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) * 0x1000000) + (mac[off + 1] << 16) + (mac[off + 2] << 8) + mac[off + 3];
  return String(bin % (10 ** digits)).padStart(digits, '0');
}

// 返回匹配的 step（防重放用），不匹配返回 0
export async function verifyTotp(secret, code, { window = 1 } = {}) {
  const c = String(code || '').trim();
  if (!/^\d{6}$/.test(c)) return 0;
  const step = currentStep();
  for (let d = -window; d <= window; d++) {
    const s = step + d;
    if (s < 1) continue;
    if (await totpCode(secret, s) === c) return s;
  }
  return 0;
}
