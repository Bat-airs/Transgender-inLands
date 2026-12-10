// 版本号与「全部运行信息」。
//
// 只在这一处定义，下面四个地方都从这里取，不会各写一个：
//   前台 /api/version（公开，只给版本和运行时）
//   后台 /admin/api/runtime（要 admin.access，给完整信息）
//   网页终端的 version / overview 命令
//   命令行客户端 trsh 的 banner 与 `trsh version`
//
// 跨旗（标准跨性别旗）五条纹在这里也定义一次：网页终端画成一条 CSS 渐变，
// 命令行画成 ANSI 24 位真彩，色值相同，不会两边跑偏。
import { now, shanghaiDay } from './lib.js';

export const SITE_NAME = 'MTF群岛';
export const SITE_VERSION = '0.3.1';
// 与 wrangler.toml 的 compatibility_date 对齐 —— test/version-flag.mjs 会读文件比对，
// 改了 wrangler.toml 忘了改这里，测试会失败而不是悄悄说谎。
export const COMPAT_DATE = '2026-07-20';

// 标准五条纹：浅蓝 / 粉 / 白 / 粉 / 浅蓝
export const TRANS_FLAG = ['#5BCEFA', '#F5A9B8', '#FFFFFF', '#F5A9B8', '#5BCEFA'];

// 「全部运行信息」：每一项都是当场能验的东西，不写猜测的字段。
// 例如 runtime 直接读 navigator.userAgent（workerd 会自报家门），
// 绑定看 env 上真的有哪个对象，不靠配置文件猜。
export function runtimeInfo(env) {
  let ua = '';
  try { ua = String(navigator.userAgent || ''); } catch { ua = ''; }
  let edge = false;
  try { edge = !!(caches && caches.default); } catch { edge = false; }

  return {
    name: SITE_NAME,
    version: SITE_VERSION,
    compat: COMPAT_DATE,
    runtime: ua || 'Cloudflare Workers',
    edge,
    env: env.DEV_MODE === '1' ? '本地开发' : '生产',
    bindings: {
      DB: !!env.DB,
      FILES: !!env.FILES,
      ASSETS: !!env.ASSETS,
    },
    features: {
      turnstile: !!(env.TURNSTILE_SITE_KEY || env.TURNSTILE_SECRET),
      keycloak: !!env.KEYCLOAK_CLIENT_ID,
      github: !!env.GITHUB_CLIENT_ID,
      google: !!env.GOOGLE_CLIENT_ID,
      x: !!env.X_CLIENT_ID,
    },
    time: now(),
    day: shanghaiDay(),
  };
}
