import { json, err } from './lib.js';
import { requestCode, verifyCode, currentUser, logout } from './auth.js';
import { keycloakStart, keycloakCallback } from './oidc.js';
import { socialStart, socialCallback, socialSignupInfo, socialSignupComplete, socialEnabled, socialHidden } from './social.js';
import { publicMe, updateProfile, listProfiles, deleteMe, panic, cityStats, uploadProfileImage, deleteProfileImage, profileImage, profileView, lookupByUid, lookupProfile } from './profiles.js';
import { reveal, createRequest, listRequests, decide, report, block } from './contacts.js';
import { createTicket, myTickets, unreadTickets, ticketDetail, replyTicket, closeTicket, ticketImage } from './tickets.js';
import { listFriends, sendRequest as sendFriendRequest, decideFriendRequest, removeFriend } from './friends.js';
import { adminActor, adminApi } from './admin.js';
import { adminAuthApi, adminFromRequest } from './adminauth.js';
import { publicSiteConfig } from './site.js';
import { runtimeInfo, SITE_VERSION, COMPAT_DATE, TRANS_FLAG, SITE_NAME } from './version.js';
import { devCodes } from './dev.js';
import { gatePaper, gateSubmit, practiceList, practiceAnswer, hasGatePass } from './quizbank.js';
import { getTwofa, setupTwofa, enableTwofa, disableTwofa } from './twofa.js';
import { publicHome, homeImage } from './home.js';
import { userHomePublic, userHomeImage, getMyHome, saveMyHome, deleteMyHome, uploadMyHomeImage } from './userhome.js';
import { feed, createPost, deletePost, postImage, userPosts, uploadPostFile, postFile, previewPostFile } from './posts.js';
import { listThreads, unreadSummary, openThread, threadMessages, sendMessage, markRead } from './im.js';
import {
  listConversations, unreadTotal, openDm, createGroup, conversationDetail, messages,
  sendMessage as chatSend, markRead as chatMarkRead, recallMessage, updateGroup, addMembers,
  removeMember, leaveGroup, dissolveGroup, transferOwner, setMemberRole,
  uploadAttachment, attachment, contacts,
  muteMember, setGroupPerms, exportConversation, listStickers, addSticker, removeSticker,
} from './chat.js';
import { runScheduledCleanup } from './cleanup.js';
import { recordError } from './errors.js';
import { publicMemorials, publicMemorialImage } from './memorial.js';
import { getCoins, checkin, coinBalance } from './coins.js';
import {
  meetHome, meetJoin, meetLeave, tossBottle, myBottles, deleteBottle,
  confirmIntent, myIntents, reportBottle, myContactViews,
} from './meet.js';

// 这些路径不是用户名，别被 /<handle> 的自动跳转截走
const PROFILE_PATH_SKIP = new Set(['admin', 'api', 'dev', 'assets', 'vendor', 'number']);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    // 先解码再判后台前缀，防 /admin%2Ehtml 这类编码绕过后被 assets 当 /admin.html。
    const pd = (() => { try { return decodeURIComponent(p); } catch { return p; } })();
    const m = req.method;

    try {
      if (pd === '/admin/login' || pd === '/admin/login.html') {
        // 后台登录页本身不要求登录；已登录就直接进后台
        const a = await adminFromRequest(req, env).catch(() => null);
        if (a) return new Response(null, { status: 302, headers: { location: '/admin' } });
        return env.ASSETS.fetch(new Request(new URL('/admin-login.html', url), req));
      }
      // 这几个接口本身不能要求已登录
      if (pd.startsWith('/admin/api/auth/')) return await adminAuthApi(req, env, url);

      if (pd === '/admin' || pd === '/admin.html' || pd.startsWith('/admin/')) {
        const actor = await adminActor(req, env);
        if (!actor.who) {
          if (pd.startsWith('/admin/api/')) return err('需要管理员登录', 401);
          // 页面入口也要鉴权：没登录去登录页，登录完再回来
          const next = encodeURIComponent(pd + url.search);
          return new Response(null, { status: 302, headers: { location: '/admin/login?next=' + next } });
        }
        if (pd.startsWith('/admin/api/')) return adminApi(req, env, url, actor);
        return env.ASSETS.fetch(new Request(new URL('/admin.html', url), req));
      }

      if (p === '/dev/codes') return devCodes(req, env);
      // 自检钩子：故意抛一个错，用来验证「500 → error_log → 后台运维页 → 终端 errors」这条路是通的。
      // 只在 DEV_MODE=1 时存在，线上返回 404 —— 和 /dev/codes 同一条规矩。
      // 有它才能真测错误记录：正式接口不该为了测试留一个必然报错的口子。
      if (p === '/dev/boom' && env.DEV_MODE === '1') {
        throw new Error('dev/boom 自检错误：' + (url.searchParams.get('tag') || 'no-tag'));
      }

      if (p === '/') return env.ASSETS.fetch(new Request(new URL('/index.html', url), req));

      // 资料页地址兼容：/Number/<uid>、/Number/me、/<uid>、/<handle> 都 302 到 hash 路由。
      if (m === 'GET' && !p.startsWith('/api')) {
        const nm = p.match(/^\/Number\/(\d{1,12}|me)\/?$/i);
        if (nm) {
          const to = nm[1].toLowerCase() === 'me' ? '/#/me' : '/#/Number/' + nm[1];
          return new Response(null, { status: 302, headers: { location: to } });
        }
        const sg = p.match(/^\/([^/]+)\/?$/);
        if (sg) {
          const s = sg[1];
          if (/^\d{1,12}$/.test(s)) return new Response(null, { status: 302, headers: { location: '/#/Number/' + s } });
          if (!PROFILE_PATH_SKIP.has(s.toLowerCase()) && /^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(s)) {
            return new Response(null, { status: 302, headers: { location: '/#/' + s } });
          }
        }
      }
      if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);

      // 简单 CSRF 防护：写操作必须同源
      if (m !== 'GET') {
        const origin = req.headers.get('origin');
        if (origin && origin !== url.origin) return err('bad origin', 403);
      }

      if (m === 'POST' && p === '/api/auth/request-code') return requestCode(req, env);
      if (m === 'POST' && p === '/api/auth/verify-code') return verifyCode(req, env);
      if (m === 'POST' && p === '/api/auth/logout') return logout(req, env);
      // 跨岛账号登录：授权码 + PKCE，回调后落本站会话
      if (m === 'GET' && p === '/api/auth/keycloak/start') return keycloakStart(req, env);
      if (m === 'GET' && p === '/api/auth/keycloak/callback') return keycloakCallback(req, env);
      // 社交登录：GitHub / Google / X 直连 OAuth 2.0，回调后落本站会话
      if (m === 'GET' && p === '/api/auth/github/start') return socialStart(req, env, 'github');
      if (m === 'GET' && p === '/api/auth/github/callback') return socialCallback(req, env, 'github');
      if (m === 'GET' && p === '/api/auth/google/start') return socialStart(req, env, 'google');
      if (m === 'GET' && p === '/api/auth/google/callback') return socialCallback(req, env, 'google');
      if (m === 'GET' && p === '/api/auth/x/start') return socialStart(req, env, 'x');
      if (m === 'GET' && p === '/api/auth/x/callback') return socialCallback(req, env, 'x');
      // 社交注册：授权后先到「继续注册」页，问一次邮箱（可选）再建档
      if (m === 'GET' && p === '/api/auth/social/signup-info') return socialSignupInfo(req, env);
      if (m === 'POST' && p === '/api/auth/social/signup') return socialSignupComplete(req, env);

      if (m === 'GET' && p === '/api/home') return publicHome(env);
      // 纪念墙，公开
      if (m === 'GET' && p === '/api/memorials') return publicMemorials(env);
      const memImg = p.match(/^\/api\/memorials\/img\/([a-f0-9]{32})$/);
      if (m === 'GET' && memImg) return publicMemorialImage(env, memImg[1]);
      const im = p.match(/^\/api\/home\/img\/([a-f0-9]{32})$/);
      if (m === 'GET' && im) return homeImage(env, im[1]);

      // 个人主页：公开读，只有审核通过的才返回内容
      const uhi = p.match(/^\/api\/u\/([a-f0-9]{32})\/home\/img\/([a-f0-9]{32})$/);
      if (m === 'GET' && uhi) return userHomeImage(req, env, uhi[1], uhi[2]);
      const uhp = p.match(/^\/api\/u\/([a-f0-9]{32})\/home$/);
      if (m === 'GET' && uhp) return userHomePublic(req, env, uhp[1]);
      // 头像 / 相册图，内部按可见性和审核状态放行
      const upi = p.match(/^\/api\/u\/([a-f0-9]{32})\/img\/([a-f0-9]{32})$/);
      if (m === 'GET' && upi) return profileImage(req, env, upi[1], upi[2]);

      const me = await currentUser(req, env);
      if (m === 'GET' && p === '/api/profiles') return listProfiles(url, env, me);
      if (m === 'GET' && p === '/api/stats') return cityStats(env);
      // 版本与运行时：公开，只给「版本 + 运行时」这类不敏感的东西。
      // 绑定、功能开关、库内计数在 /admin/api/runtime（要登录）。
      if (m === 'GET' && p === '/api/version') {
        const i = runtimeInfo(env);
        return json({
          name: SITE_NAME, version: SITE_VERSION, compat: COMPAT_DATE,
          runtime: i.runtime, env: i.env, time: i.time,
          flag: TRANS_FLAG,
        });
      }
      if (m === 'GET' && p === '/api/config') {
        return json({
          turnstileSiteKey: env.TURNSTILE_SITE_KEY || '',
          dev: env.DEV_MODE === '1',
          keycloak: !!env.KEYCLOAK_CLIENT_ID,
          social: socialEnabled(env),
          socialHidden: socialHidden(env),
          ...(await publicSiteConfig(env)),
        });
      }

      if (m === 'GET' && p === '/api/lookup') return lookupProfile(req, env, me, url);
      if (!me) return err('请先登录', 401);
      // 按 UID 找人，加好友、开私信前用
      if (m === 'GET' && p === '/api/users/by-uid') return lookupByUid(req, env, me, url);
      // 注册准入：还没填昵称的人先答准入卷
      if (m === 'GET' && p === '/api/quiz/gate') return gatePaper(env, me, url);
      if (m === 'POST' && p === '/api/quiz/gate') return gateSubmit(req, env, me);
      // 题库，登录后可见
      if (m === 'GET' && p === '/api/quiz/questions') return practiceList(env, url);
      if (m === 'POST' && p === '/api/quiz/answer') return practiceAnswer(req, env);
      if (m === 'GET' && p === '/api/me') {
        const pv = await profileView(req, env, me, me);
        // 登录方式：邮箱 + 已绑的第三方（GitHub / Google / X）+ 跨岛账号
        let ids = { results: [] };
        try { ids = await env.DB.prepare('SELECT provider FROM oauth_identities WHERE user_id = ?').bind(me.id).all(); } catch {}
        const logins = ['email', ...ids.results.map(r => r.provider)];
        if (me.keycloak_sub) logins.push('keycloak');
        return json({ ...publicMe(me), album: pv.album || [], gatePassed: await hasGatePass(env, me.id), coins: await coinBalance(env, me.id), logins });
      }
      // 鱼板币：余额、流水、签到
      if (m === 'GET' && p === '/api/me/coins') return getCoins(env, me);
      if (m === 'POST' && p === '/api/me/coins/checkin') return checkin(env, me);
      // 广场发帖
      if (m === 'GET' && p === '/api/posts') return feed(env, me, url);
      if (m === 'POST' && p === '/api/posts') return createPost(req, env, me);
      let pdi;
      if (m === 'GET' && (pdi = p.match(/^\/api\/posts\/img\/([a-f0-9]{32})$/))) return postImage(req, env, pdi[1]);
      // 岛附件：先上传拿 id，发帖时带 files: [id...]
      if (m === 'POST' && p === '/api/posts/files') return uploadPostFile(req, env, me);
      let pfv;
      if (m === 'GET' && (pfv = p.match(/^\/api\/posts\/file\/([a-f0-9]{32})\/preview$/))) return previewPostFile(req, env, pfv[1]);
      let pdf;
      if (m === 'GET' && (pdf = p.match(/^\/api\/posts\/file\/([a-f0-9]{32})$/))) return postFile(req, env, pdf[1]);
      let upo;
      if (m === 'GET' && (upo = p.match(/^\/api\/u\/([a-f0-9]{32})\/posts$/))) return userPosts(env, me, upo[1], url);
      let pdd;
      if (m === 'DELETE' && (pdd = p.match(/^\/api\/posts\/([a-f0-9]{32})$/))) return deletePost(env, me, pdd[1]);
      if (m === 'GET' && p === '/api/me/home') return getMyHome(env, me);
      if (m === 'PUT' && p === '/api/me/home') return saveMyHome(req, env, me);
      if (m === 'DELETE' && p === '/api/me/home') return deleteMyHome(env, me);
      if (m === 'POST' && p === '/api/me/home/img') return uploadMyHomeImage(req, env, me);
      if (m === 'GET' && p === '/api/me/2fa') return getTwofa(env, me);
      if (m === 'POST' && p === '/api/me/2fa/setup') return setupTwofa(env, me);
      if (m === 'POST' && p === '/api/me/2fa/enable') return enableTwofa(req, env, me);
      if (m === 'POST' && p === '/api/me/2fa/disable') return disableTwofa(req, env, me);
      if (m === 'PUT' && p === '/api/me/profile') return updateProfile(req, env, me);
      if (m === 'POST' && p === '/api/me/avatar') return uploadProfileImage(req, env, me, 'avatar');
      if (m === 'DELETE' && p === '/api/me/avatar') {
        const av = await env.DB.prepare("SELECT id FROM profile_images WHERE user_id = ? AND kind = 'avatar'").bind(me.id).first('id');
        if (!av) return json({ ok: true });
        return deleteProfileImage(env, me, av, 'avatar');
      }
      if (m === 'POST' && p === '/api/me/album/img') return uploadProfileImage(req, env, me, 'album');
      let ai;
      if (m === 'DELETE' && (ai = p.match(/^\/api\/me\/album\/img\/([a-f0-9]{32})$/))) return deleteProfileImage(env, me, ai[1], 'album');
      if (m === 'DELETE' && p === '/api/me') return deleteMe(env, me);
      if (m === 'POST' && p === '/api/me/panic') return panic(req, env, me);
      if (m === 'GET' && p === '/api/contact-requests') return listRequests(env, me);
      if (m === 'POST' && p === '/api/contact-requests') return createRequest(req, env, me);
      // 工单：用户提交，管理员在后台回复
      if (m === 'GET' && p === '/api/tickets') return myTickets(env, me);
      if (m === 'POST' && p === '/api/tickets') return createTicket(req, env, me);
      if (m === 'GET' && p === '/api/tickets/unread') return unreadTickets(env, me);
      let tki;
      if (m === 'GET' && (tki = p.match(/^\/api\/tickets\/img\/([a-f0-9]{32})$/))) return ticketImage(req, env, tki[1]);
      let tk;
      if (m === 'GET' && (tk = p.match(/^\/api\/tickets\/([a-f0-9]{32})$/))) return ticketDetail(env, me, tk[1]);
      if (m === 'POST' && (tk = p.match(/^\/api\/tickets\/([a-f0-9]{32})\/messages$/))) return replyTicket(req, env, me, tk[1]);
      if (m === 'POST' && (tk = p.match(/^\/api\/tickets\/([a-f0-9]{32})\/close$/))) return closeTicket(env, me, tk[1]);
      // 好友系统；私信只在好友之间
      if (m === 'GET' && p === '/api/friends') return listFriends(env, me);
      if (m === 'POST' && p === '/api/friend-requests') return sendFriendRequest(req, env, me);
      let frq;
      if (m === 'POST' && (frq = p.match(/^\/api\/friend-requests\/([a-f0-9]{32})\/decide$/))) return decideFriendRequest(req, env, me, frq[1]);
      let frm;
      if (m === 'DELETE' && (frm = p.match(/^\/api\/friends\/([a-f0-9]{32})$/))) return removeFriend(env, me, frm[1]);
      // 站内私信（旧接口，前端已迁到 /api/chat/*；保留给老链接和旧客户端）
      if (m === 'GET' && p === '/api/im/unread') return unreadSummary(env, me);
      if (m === 'GET' && p === '/api/im/threads') return listThreads(env, me);
      if (m === 'POST' && p === '/api/im/threads') return openThread(req, env, me);
      let imt;
      if (m === 'GET' && (imt = p.match(/^\/api\/im\/threads\/([a-f0-9]{32})\/messages$/))) return threadMessages(env, me, imt[1], url);
      if (m === 'POST' && (imt = p.match(/^\/api\/im\/threads\/([a-f0-9]{32})\/messages$/))) return sendMessage(req, env, me, imt[1]);
      if (m === 'POST' && (imt = p.match(/^\/api\/im\/threads\/([a-f0-9]{32})\/read$/))) return markRead(env, me, imt[1]);

      // 聊天（QQ 式）：会话 / 联系人 / 消息 / 群管理 / 附件
      if (m === 'GET' && p === '/api/chat/unread') return unreadTotal(env, me);
      if (m === 'GET' && p === '/api/chat/contacts') return contacts(env, me);
      if (m === 'GET' && p === '/api/chat/conversations') return listConversations(env, me);
      if (m === 'POST' && p === '/api/chat/conversations') return openDm(req, env, me);
      if (m === 'POST' && p === '/api/chat/groups') return createGroup(req, env, me);
      if (m === 'POST' && p === '/api/chat/upload') return uploadAttachment(req, env, me, url);
      let cat;
      if (m === 'GET' && (cat = p.match(/^\/api\/chat\/att\/([a-f0-9]{32})$/))) return attachment(req, env, me, cat[1]);
      let cc;
      if (m === 'GET' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})$/))) return conversationDetail(env, me, cc[1]);
      if (m === 'PATCH' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})$/))) return updateGroup(req, env, me, cc[1]);
      if (m === 'GET' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/messages$/))) return messages(req, env, me, cc[1], url);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/messages$/))) return chatSend(req, env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/read$/))) return chatMarkRead(env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/members$/))) return addMembers(req, env, me, cc[1]);
      if (m === 'DELETE' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/members$/))) return removeMember(req, env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/leave$/))) return leaveGroup(env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/dissolve$/))) return dissolveGroup(env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/transfer$/))) return transferOwner(req, env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/role$/))) return setMemberRole(req, env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/mute$/))) return muteMember(req, env, me, cc[1]);
      if (m === 'POST' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/perms$/))) return setGroupPerms(req, env, me, cc[1]);
      if (m === 'GET' && (cc = p.match(/^\/api\/chat\/conversations\/([a-f0-9]{32})\/export$/))) return exportConversation(env, me, cc[1]);
      // 表情包收藏
      if (m === 'GET' && p === '/api/chat/stickers') return listStickers(env, me);
      if (m === 'POST' && p === '/api/chat/stickers') return addSticker(req, env, me);
      let cs;
      if (m === 'DELETE' && (cs = p.match(/^\/api\/chat\/stickers\/([a-f0-9]{32})$/))) return removeSticker(env, me, cs[1]);
      let cm;
      if (m === 'POST' && (cm = p.match(/^\/api\/chat\/messages\/([a-f0-9]{32})\/recall$/))) return recallMessage(env, me, String((await req.json().catch(() => ({}))).conv_id || ''), cm[1]);
      if (m === 'POST' && p === '/api/reports') return report(req, env, me);
      if (m === 'POST' && p === '/api/blocks') return block(req, env, me);

      // 漂流瓶广场：按省 / 市扔瓶子 / 捞瓶子 / 邀约留痕
      if (m === 'GET' && p === '/api/meet') return meetHome(env, me, url);
      if (m === 'POST' && p === '/api/meet/join') return meetJoin(req, env, me);
      if (m === 'POST' && p === '/api/meet/leave') return meetLeave(env, me);
      if (m === 'GET' && p === '/api/meet/bottles') return myBottles(env, me);
      if (m === 'POST' && p === '/api/meet/bottles') return tossBottle(req, env, me, ctx);
      let mb;
      if (m === 'DELETE' && (mb = p.match(/^\/api\/meet\/bottles\/([a-f0-9]{32})$/))) return deleteBottle(env, me, mb[1]);
      if (m === 'POST' && (mb = p.match(/^\/api\/meet\/bottles\/([a-f0-9]{32})\/report$/))) return reportBottle(req, env, me, mb[1]);
      if (m === 'GET' && p === '/api/meet/intents') return myIntents(env, me);
      if (m === 'POST' && p === '/api/meet/intents') return confirmIntent(req, env, me);
      // 谁看过我的联系方式（rules.html 承诺过的那句）
      if (m === 'GET' && p === '/api/me/contact-views') return myContactViews(env, me);

      let r;
      if (m === 'POST' && (r = p.match(/^\/api\/profiles\/([a-f0-9]{32})\/reveal$/))) return reveal(env, me, r[1]);
      if (m === 'POST' && (r = p.match(/^\/api\/contact-requests\/([a-f0-9]{32})\/decide$/))) return decide(req, env, me, r[1]);

      return err('not found', 404);
    } catch (e) {
      // 兜底：先把错误落进 error_log，再回 500。
      // 以前这里只有 console.error(e)：本地能看终端，线上 wrangler tail 一关就查无实据。
      // recordError 自带 try/catch，记日志失败也绝不会盖掉原始错误（见 src/errors.js 的三条约束）。
      // 等它写完再返回：Worker 里 ctx.waitUntil 可能在响应之后才跑，
      // 而这条错误记录正是我们想「确定留下」的东西。
      try {
        const me = await currentUser(req, env).catch(() => null);
        await recordError(env, { path: pd, method: m, userId: me ? me.id : '', error: e });
      } catch (inner) {
        // currentUser 自己也可能炸（库坏了），那样至少记一条不带用户的
        try { await recordError(env, { path: pd, method: m, error: e }); } catch {}
      }
      console.error(e);
      return err('服务器出错了', 500);
    }
  },

  // 定时任务（wrangler.toml 的 [triggers]，每天 04:23 一次）：
  // 清理解散超过 3 天的群 + 所有过期表（会话、验证码、state、限流记录…）。
  // 之前这里只跑了 purgeExpiredGroups —— src/shadow.js 那句「由 scheduled 顺手跑」
  // 是一句没兑现的注释，现在整批都在 src/cleanup.js 里。
  // scheduled 本身绝不抛：清理失败不能让下一轮定时任务不跑。
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runScheduledCleanup(env).catch(e => console.error('[CLEANUP] 整轮失败', e && e.message ? e.message : e))
    );
  },
};
