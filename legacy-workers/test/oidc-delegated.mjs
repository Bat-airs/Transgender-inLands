// 端到端 + 单元测试：验证认证完全委托给 MTF Auth（auth.mtf.mom），并适配 RS256 & ES384 ID Token 算法
// 用法：node test/oidc-delegated.mjs
import assert from 'node:assert/strict';
import { mtfCallback, verifyIdToken } from '../src/oidc.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
let pass = 0;

async function test(name, fn) {
  await fn();
  pass++;
  console.log('✓', name);
}

const b64url = buf => Buffer.from(buf).toString('base64url');
const b64urlJson = obj => b64url(JSON.stringify(obj));

async function signJwt(header, payload, privateKey, alg) {
  const input = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const data = new TextEncoder().encode(input);
  const sigAlg = alg === 'ES384' ? { name: 'ECDSA', hash: 'SHA-384' } : { name: 'RSASSA-PKCS1-v1_5' };
  const sig = await crypto.subtle.sign(sigAlg, privateKey, data);
  return `${input}.${b64url(new Uint8Array(sig))}`;
}

// 1) /api/config 返回委托认证配置且关闭邀请码
await test('GET /api/config 暴露 MTF 委托认证与关闭邀请码', async () => {
  const r = await fetch(`${BASE}/api/config`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.mtfAuth, true);
  assert.equal(j.authDelegated, true);
  assert.equal(j.authIssuer, 'https://auth.mtf.mom/realms/prod');
  assert.equal(j.inviteRequired, false);
  assert.deepEqual(j.idpHints, ['github', 'google']);
});

// 2) 旧认证与直连社交回调全部停用（410）
const disabledRoutes = [
  ['POST', '/api/auth/request-code'],
  ['POST', '/api/auth/verify-code'],
  ['GET', '/api/auth/github/start'],
  ['GET', '/api/auth/github/callback?code=x&state=y'],
  ['GET', '/api/auth/google/start'],
  ['GET', '/api/auth/google/callback?code=x&state=y'],
  ['GET', '/api/auth/x/start'],
  ['GET', '/api/auth/x/callback?code=x&state=y'],
  ['GET', '/api/auth/social/signup-info?ticket=abc'],
  ['POST', '/api/auth/social/signup'],
];
for (const [method, path] of disabledRoutes) {
  await test(`${method} ${path.split('?')[0]} 已停用并返回 410`, async () => {
    const r = await fetch(`${BASE}${path}`, { method, redirect: 'manual' });
    assert.equal(r.status, 410);
  });
}

// 3) /api/auth/mtf/start 正确使用 discovery 并传递 nonce / login_hint / kc_idp_hint
await test('GET /api/auth/mtf/start 基础跳转（含 PKCE 与 nonce）', async () => {
  const r = await fetch(`${BASE}/api/auth/mtf/start`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://auth.mtf.mom/realms/prod/api/accounts/authorize');
  assert.equal(loc.searchParams.get('client_id'), 'app_JHQwKlsILxN1Y9hnZ6Rf');
  assert.equal(loc.searchParams.get('redirect_uri'), `${BASE}/api/auth/mtf/callback`);
  assert.equal(loc.searchParams.get('response_type'), 'code');
  assert.equal(loc.searchParams.get('scope'), 'openid email profile');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(loc.searchParams.get('state'));
  assert.ok(loc.searchParams.get('nonce'));
  assert.ok(loc.searchParams.get('code_challenge'));
  assert.equal(loc.searchParams.get('login_hint'), null);
  assert.equal(loc.searchParams.get('kc_idp_hint'), null);
});

await test('GET /api/auth/mtf/start?login_hint=... 透传 login_hint', async () => {
  const r = await fetch(`${BASE}/api/auth/mtf/start?login_hint=alice%40example.com`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.searchParams.get('login_hint'), 'alice@example.com');
  assert.equal(loc.searchParams.get('kc_idp_hint'), null);
});

for (const idp of ['github', 'google']) {
  await test(`GET /api/auth/mtf/start?kc_idp_hint=${idp} 透传 kc_idp_hint`, async () => {
    const r = await fetch(`${BASE}/api/auth/mtf/start?kc_idp_hint=${idp}`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location'));
    assert.equal(loc.searchParams.get('kc_idp_hint'), idp);
  });
}

await test('GET /api/auth/mtf/start 同时透传 login_hint 与 kc_idp_hint=google', async () => {
  const r = await fetch(`${BASE}/api/auth/mtf/start?login_hint=bob&kc_idp_hint=google`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.searchParams.get('login_hint'), 'bob');
  assert.equal(loc.searchParams.get('kc_idp_hint'), 'google');
});

await test('GET /api/auth/mtf/start 非法 kc_idp_hint 返回 400', async () => {
  const r = await fetch(`${BASE}/api/auth/mtf/start?kc_idp_hint=twitter`, { redirect: 'manual' });
  assert.equal(r.status, 400);
});

// 4) ID Token 验签测试：生成真实 ES384（P-384）和 RS256 密钥对
const es384Pair = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-384' },
  true,
  ['sign', 'verify']
);
const es384PubJwk = { ...(await crypto.subtle.exportKey('jwk', es384Pair.publicKey)), kid: 'kid-es384', alg: 'ES384', use: 'sig' };

const rs256Pair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
);
const rs256PubJwk = { ...(await crypto.subtle.exportKey('jwk', rs256Pair.publicKey)), kid: 'kid-rs256', alg: 'RS256', use: 'sig' };
const encOnlyJwk = { ...rs256PubJwk, kid: 'kid-enc', alg: 'RSA-OAEP', use: 'enc' };

const mockDisc = {
  issuer: 'https://mock.auth/realms/prod',
  authorization_endpoint: 'https://mock.auth/authorize',
  token_endpoint: 'https://mock.auth/token',
  userinfo_endpoint: 'https://mock.auth/userinfo',
  jwks_uri: 'https://mock.auth/certs',
  id_token_signing_alg_values_supported: ['RS256', 'ES384'],
};

await test('verifyIdToken 支持 ES384（P-384）与 RS256 并拒绝篡改/错算法/错 nonce/加密密钥', async () => {
  const origFetch = globalThis.fetch;
  let jwksKeys = [encOnlyJwk, rs256PubJwk]; // 初始不含 es384，测试自动刷新 JWKS 轮换
  let jwksHits = 0;
  globalThis.fetch = async url => {
    if (String(url) === mockDisc.jwks_uri) {
      jwksHits++;
      if (jwksHits >= 2) jwksKeys = [encOnlyJwk, rs256PubJwk, es384PubJwk];
      return new Response(JSON.stringify({ keys: jwksKeys }), { status: 200 });
    }
    throw new Error('unexpected fetch ' + url);
  };

  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const baseClaims = {
      iss: mockDisc.issuer,
      sub: 'user-es384-1',
      aud: 'app_JHQwKlsILxN1Y9hnZ6Rf',
      exp: nowSec + 300,
      iat: nowSec,
      nonce: 'nonce_abc',
      email: 'luna@example.com',
      email_verified: true,
    };

    // RS256 通过
    const rsToken = await signJwt({ alg: 'RS256', typ: 'JWT', kid: 'kid-rs256' }, baseClaims, rs256Pair.privateKey, 'RS256');
    const c1 = await verifyIdToken(rsToken, { disc: mockDisc, clientId: 'app_JHQwKlsILxN1Y9hnZ6Rf', expectedNonce: 'nonce_abc' });
    assert.equal(c1.sub, 'user-es384-1');

    // ES384 触发 JWKS 强制刷新并通过
    const esToken = await signJwt({ alg: 'ES384', typ: 'JWT', kid: 'kid-es384' }, baseClaims, es384Pair.privateKey, 'ES384');
    const c2 = await verifyIdToken(esToken, { disc: mockDisc, clientId: 'app_JHQwKlsILxN1Y9hnZ6Rf', expectedNonce: 'nonce_abc' });
    assert.equal(c2.sub, 'user-es384-1');
    assert.ok(jwksHits >= 2, 'should refresh jwks on unknown kid');

    // 篡改 payload 必须拒绝
    const [h, , s] = esToken.split('.');
    const tampered = `${h}.${b64urlJson({ ...baseClaims, sub: 'evil-admin' })}.${s}`;
    await assert.rejects(() => verifyIdToken(tampered, { disc: mockDisc, clientId: 'app_JHQwKlsILxN1Y9hnZ6Rf', expectedNonce: 'nonce_abc' }), /signature/);

    // nonce 不匹配必须拒绝
    await assert.rejects(() => verifyIdToken(esToken, { disc: mockDisc, clientId: 'app_JHQwKlsILxN1Y9hnZ6Rf', expectedNonce: 'wrong_nonce' }), /nonce/);

    // alg=none / HS256 必须拒绝
    const noneToken = `${b64urlJson({ alg: 'none', typ: 'JWT' })}.${b64urlJson(baseClaims)}.`;
    await assert.rejects(() => verifyIdToken(noneToken, { disc: mockDisc, clientId: 'app_JHQwKlsILxN1Y9hnZ6Rf', expectedNonce: 'nonce_abc' }), /unsupported/);

    // 尝试拿 use:"enc" 密钥 kid 验签必须拒绝
    const encKidToken = await signJwt({ alg: 'RS256', typ: 'JWT', kid: 'kid-enc' }, baseClaims, rs256Pair.privateKey, 'RS256');
    await assert.rejects(() => verifyIdToken(encKidToken, { disc: mockDisc, clientId: 'app_JHQwKlsILxN1Y9hnZ6Rf', expectedNonce: 'nonce_abc' }), /no matching jwk/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// 5) 单元测试 mtfCallback：ES384 ID Token 验签 + 无需邀请码建号 + 自动采用 preferred_username
await test('mtfCallback 使用 ES384 ID Token 完成首次回调建号并签发 sid', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const states = new Map([['st_new', { state: 'st_new', verifier: 'ver_1', nonce: 'n_es384', invite: '', handle: '', created_at: nowSec }]]);
  const users = [];
  const sessions = [];
  const audits = [];

  const mockDB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes('FROM oidc_states WHERE state = ?')) return states.get(args[0]) || null;
              if (sql.includes('FROM users WHERE keycloak_sub = ?')) return users.find(u => u.keycloak_sub === args[0]) || null;
              if (sql.includes('FROM users WHERE email = ?')) return users.find(u => u.email === args[0]) || null;
              if (sql.includes('FROM users WHERE handle = ?')) return users.find(u => u.handle === args[0]) || null;
              if (sql.includes('FROM users WHERE uid = ?')) return users.find(u => u.uid === args[0]) || null;
              if (sql.includes('FROM users WHERE id = ?')) return users.find(u => u.id === args[0]) || null;
              return null;
            },
            async all() {
              if (sql.includes('FROM site_config')) {
                return { results: [{ k: 'registration_open', v: '1' }, { k: 'invite_required', v: '1' }] };
              }
              return { results: [] };
            },
            async run() {
              if (sql.includes('DELETE FROM oidc_states')) states.delete(args[0]);
              if (sql.includes('INSERT INTO users')) {
                const [id, uid, email, handle, email_verified_at, keycloak_sub, created_at] = args;
                users.push({ id, uid, email, handle, email_verified_at, keycloak_sub, created_at, status: 'hidden' });
              }
              if (sql.includes('INSERT INTO sessions')) sessions.push(args);
              if (sql.includes('INSERT INTO audit_log')) audits.push(args);
              return { success: true };
            },
          };
        },
        async all() {
          if (sql.includes('FROM site_config')) {
            return { results: [{ k: 'registration_open', v: '1' }, { k: 'invite_required', v: '1' }] };
          }
          return { results: [] };
        },
      };
    },
    async batch(stmts) {
      for (const s of stmts) await s.run();
    },
  };

  const idToken = await signJwt(
    { alg: 'ES384', typ: 'JWT', kid: 'kid-es384' },
    {
      iss: 'https://mock2.auth/realms/test',
      sub: 'mtf-sub-es384',
      aud: 'app_JHQwKlsILxN1Y9hnZ6Rf',
      exp: nowSec + 300,
      iat: nowSec,
      nonce: 'n_es384',
      email: 'Alice@Example.com',
      email_verified: true,
      preferred_username: 'Alice_01',
    },
    es384Pair.privateKey,
    'ES384'
  );

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith('/.well-known/openid-configuration')) {
      return new Response(JSON.stringify({
        issuer: 'https://mock2.auth/realms/test',
        authorization_endpoint: 'https://mock2.auth/authorize',
        token_endpoint: 'https://mock2.auth/token',
        userinfo_endpoint: 'https://mock2.auth/userinfo',
        jwks_uri: 'https://mock2.auth/certs',
        id_token_signing_alg_values_supported: ['RS256', 'ES384'],
      }), { status: 200 });
    }
    if (u === 'https://mock2.auth/certs') {
      return new Response(JSON.stringify({ keys: [encOnlyJwk, rs256PubJwk, es384PubJwk] }), { status: 200 });
    }
    if (u === 'https://mock2.auth/token') {
      assert.equal(init.method, 'POST');
      assert.ok(init.headers.authorization.startsWith('Basic '));
      return new Response(JSON.stringify({ access_token: 'atk_123', id_token: idToken }), { status: 200 });
    }
    if (u === 'https://mock2.auth/userinfo') {
      return new Response(JSON.stringify({
        sub: 'mtf-sub-es384',
        email: 'Alice@Example.com',
        email_verified: true,
        preferred_username: 'Alice_01',
      }), { status: 200 });
    }
    throw new Error('unexpected fetch ' + u);
  };

  try {
    const env = {
      DB: mockDB,
      MTF_AUTH_ISSUER: 'https://mock2.auth/realms/test',
      MTF_AUTH_CLIENT_ID: 'app_JHQwKlsILxN1Y9hnZ6Rf',
      MTF_AUTH_CLIENT_SECRET: 'sec_test',
    };
    const req = new Request('http://127.0.0.1:8787/api/auth/mtf/callback?code=c1&state=st_new');
    const res = await mtfCallback(req, env);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/?welcome=1');
    assert.match(res.headers.get('set-cookie') || '', /^sid=/);
    assert.equal(users.length, 1);
    assert.equal(users[0].keycloak_sub, 'mtf-sub-es384');
    assert.equal(users[0].email, 'alice@example.com');
    assert.equal(users[0].handle, 'Alice_01');
    assert.equal(sessions.length, 1);
    assert.equal(states.size, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log(`\n全部通过：${pass} 项`);
