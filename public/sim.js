'use strict';
/* 模拟答题演示页（/sim.html）。纯前端，题和流程都是假的，不建账号、不写存储。
   组卷和判分照真实站的规则走，配置从 /api/config 取，离线就用默认值。 */

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* 后台设置，loadConfig 会覆盖；离线保持默认 */
const DEFAULT_CFG = { optional: 5, required: 0, passScore: 4 };
const CFG = { ...DEFAULT_CFG };
let cfgSynced = false;

const THEMES = {
  med: { name: '医疗向', hint: '雌激素 · 抗雄 · 检查 · 风险 · 就医' },
  slang: { name: '圈内黑话', hint: '黑话 · 名词 · 观念' },
  medguide: { name: '用药指南', hint: '药名 · 剂量 · 服用与监测' },
  culture: { name: '跨性别文化', hint: '旗 · 纪念日 · 术语与梗' },
  anime: { name: '二次元', hint: '跨儿角色 · 作品 · 认同与梗' },
};

async function loadConfig() {
  try {
    const r = await fetch('/api/config', { cache: 'no-store' });
    if (!r.ok) return;
    const c = await r.json();
    if (Number.isInteger(c.gateOptional)) CFG.optional = c.gateOptional;
    if (Number.isInteger(c.gateRequired)) CFG.required = c.gateRequired;
    if (Number.isInteger(c.gatePassScore)) CFG.passScore = c.gatePassScore;
    cfgSynced = true;
  } catch { /* 离线或接口挂了，用默认值 */ }
}

/* 每个方向 6 道示例题，「换一组」会换题 */
const BANK = {
  med: [
    {
      q: '跨性别女性用雌激素，舌下含服相比直接吞服，最主要的好处是？',
      opts: ['经口腔黏膜吸收，绕过肝脏首过代谢，血药浓度更平稳', '完全不会有任何副作用', '效果一定比吞服强很多', '就不需要再监测肝功能了'],
      a: 0,
      why: '舌下含服主要经口腔黏膜进入体循环，减少肝脏首过代谢；但剂量和监测仍然要听医生的，不是「没风险」。',
    },
    {
      q: '服用螺内酯（一种常见抗雄药）期间，最需要按医生安排定期检查的是？',
      opts: ['血钾和肾功能', '视力和听力', '牙齿和口腔', '身高和体重'],
      a: 0,
      why: '螺内酯可能引起高钾血症，肾功能不好时风险更高；用药期间按医嘱查血钾、肌酐。',
    },
    {
      q: '开始激素治疗（HRT）前，通常要先做的基础评估是？',
      opts: ['肝肾功能、血脂、凝血和既往病史', '只量一下身高体重', '只查视力', '什么都不用查，直接开始'],
      a: 0,
      why: 'HRT 前需要 baseline 评估，用来选方案和做后续对比；具体项目以医生开的为准。',
    },
    {
      q: '用雌激素期间，突然出现单侧小腿肿痛、呼吸急促，应该？',
      opts: ['尽快就医，警惕血栓', '忍一忍，等它自己好', '自己加大剂量压一压', '先停药就没事了'],
      a: 0,
      why: '血栓是雌激素治疗需要警惕的风险信号，这类症状不要拖，直接就医。',
    },
    {
      q: '关于乳房发育，下面哪种说法更接近实际？',
      opts: ['通常用药后几个月内开始，2–3 年逐渐稳定', '一周内就会长到最终大小', '完全不会发生', '只由遗传决定，和用药无关'],
      a: 0,
      why: '乳房发育一般在开始 HRT 后数月内出现，持续 2–3 年趋于稳定，个体差异很大。',
    },
    {
      q: '跨性别女性长期 HRT 的常规随访，通常不包括下面哪项？',
      opts: ['每年做一次全身 CT', '激素水平', '肝肾功能和血脂', '骨密度（按需）'],
      a: 0,
      why: '常规随访是激素、肝肾、血脂、骨密度等；没有「每年全身 CT」这种常规项目。',
    },
  ],
  slang: [
    {
      q: '圈内说的「糖」，通常指什么？',
      opts: ['HRT 用的激素药', '甜品和奶茶', '糖耐量检查', '糖尿病'],
      a: 0,
      why: '「吃糖」是圈内对激素治疗的俗称；真用药要按医嘱，别自己乱吃。',
    },
    {
      q: '「出柜」指的是？',
      opts: ['向别人公开自己的跨性别身份', '从柜子里出来', '退出圈子', '搬家换城市'],
      a: 0,
      why: '出柜是向他人公开身份的过程，节奏和对象都由本人决定。',
    },
    {
      q: '圈内说一个人「pass」，通常是指？',
      opts: ['被别人认作自己认同的性别', '考试及格', '传球', '通过安检'],
      a: 0,
      why: 'pass 指「被当成想要的样子」；但 pass 与否不该被拿来评判一个人的价值。',
    },
    {
      q: '圈内语境里的「蛋」，常用来指？',
      opts: ['睾丸', '鸡蛋', '药片', '零分'],
      a: 0,
      why: '圈内用「蛋」指睾丸（如「切蛋」），是黑话不是医学术语；涉及手术请以医生说法为准。',
    },
    {
      q: '「伪娘」和「跨女」的区别，下面哪种说法更准确？',
      opts: ['伪娘多指变装表达，跨女是性别认同', '两者完全一样', '伪娘就是跨女', '跨女只是伪娘的另一个叫法'],
      a: 0,
      why: '关键区分是「认同」和「表达」：伪娘通常认同为男性、以女装为表达；跨女认同为女性。具体到个人，只有本人能定义自己。',
    },
    {
      q: '「MTF」是哪个词的缩写？',
      opts: ['Male to Female', 'My Trans Friend', 'Medical Treatment Form', '一种药名'],
      a: 0,
      why: 'MTF = male-to-female，跨性别女性；现在也常用 transfem / 跨女。',
    },
  ],
  medguide: [
    {
      q: '雌激素贴片相比口服，一个常见优点是？',
      opts: ['血药浓度更平稳，少一道肝脏首过', '完全不用监测', '一定更便宜', '可以随意加量'],
      a: 0,
      why: '贴片经皮肤吸收，血药浓度相对平稳；但方案选择、剂量和监测仍然听医生的。',
    },
    {
      q: '吃螺内酯期间，比较稳妥的做法是？',
      opts: ['按医嘱查血钾，注意补水', '大量喝运动饮料补钾', '自己加量见效更快', '和止痛药随便一起吃'],
      a: 0,
      why: '螺内酯可能升血钾，补钾类饮料反而要小心；是否联用其他药先问医生。',
    },
    {
      q: '漏服一次雌激素，通常怎么处理更合理？',
      opts: ['想起就补，接近下次服药时间就跳过，不双倍', '一次吃两倍补回来', '干脆停一周', '完全不用管'],
      a: 0,
      why: '接近下次服药时间就别补，避免双倍剂量；具体以说明书和医生嘱咐为准。',
    },
    {
      q: '想停抗雄药或换方案，应该？',
      opts: ['先和医生沟通，别自己突然停', '直接停掉', '加倍吃', '先问网友'],
      a: 0,
      why: '突然停药可能引起激素波动和身体反应，方案调整交给医生。',
    },
    {
      q: '注射雌二醇时，需要特别留意的风险是？',
      opts: ['血栓与注射部位感染', '近视加深', '掉头发', '长高'],
      a: 0,
      why: '注射要规范操作；血栓风险与雌激素相关，出现异常症状要及时就医。',
    },
    {
      q: '用药期间出现持续头痛、视力模糊，应该？',
      opts: ['尽快就医，排查血栓等问题', '继续观察一个月', '自己减量', '换一种药试试'],
      a: 0,
      why: '持续头痛、视力变化可能是血压或血栓相关的信号，别拖，去看医生。',
    },
  ],
  anime: [
    {
      q: '《放浪男孩》里，二鸟修一的性别认同是？',
      opts: ['想成为男孩的女孩', '想成为女孩的男孩', '性别认同是男性', '无性恋'],
      a: 1,
      why: '修一出生时被指定为男性，但一直想成为女孩子；他和想成为男孩的高槻佳乃互为镜像。',
    },
    {
      q: '《放浪男孩》的高槻佳乃，最准确的描述是？',
      opts: ['想成为男生的女孩', '想成为女生的男孩', '跨性别女性', '顺性别女生'],
      a: 0,
      why: '佳乃出生时被指定为女性，却一直想成为男生，和修一正好相反。',
    },
    {
      q: '《世界计划》里，晓山瑞希的官方角色资料把性别写成？',
      opts: ['女性', '男性', '「？」', '未填写'],
      a: 2,
      why: '官方一直没给明确答案；英文社区多按跨女解读，国服社区长期流行「糖男论」。',
    },
    {
      q: '《别当欧尼酱了！》里，绪山真寻变成女孩的直接原因是？',
      opts: ['天生就是女孩', '妹妹绪山美波里开发的药', '魔法少女的诅咒', '性别重置手术'],
      a: 1,
      why: '真寻的妹妹美波里是天才科学家，用自己开发的药把哥哥变成了女孩子。',
    },
    {
      q: '《笨蛋、测验、召唤兽》里，木下秀吉的官方性别设定是？',
      opts: ['男性', '女性', '「秀吉的性别就是秀吉」', '跨性别女性'],
      a: 2,
      why: '作品里把秀吉的性别单列成「秀吉」，是个被玩了很多年的梗；官方设定上他仍是男性。',
    },
    {
      q: '「伪娘」和「跨女」最关键的区别是？',
      opts: ['穿不穿裙子', '声音高低', '性别认同：伪娘认同男性，跨女认同女性', '年龄大小'],
      a: 2,
      why: '伪娘是性别表达层面的角色类型/梗，跨女是性别认同；把两者混为一谈会抹掉跨女的经验。',
    },
  ],
};

/* 题目的卷子角色：必答 / 自选默认 1 分，fixed 那题不受方向影响 */
BANK.slang[4].kind = 'fixed'; BANK.slang[4].score = 2;
BANK.med[3].kind = 'required';
BANK.anime[2].kind = 'required';
BANK.medguide[5].kind = 'required';

/* ---------- 状态：只在内存里 ---------- */
const ST = { step: 'pick', themes: [], paper: [], idx: 0, answers: {}, score: 0, passed: false, passScore: 4, maxScore: 0 };
window.__SIM_STATE = ST; // 自动化测试读这个

const themeName = () => (ST.themes || []).map(k => (THEMES[k] || {}).name || k).join(' + ') || '未选';
const allQuestions = () => Object.entries(BANK).flatMap(([theme, arr]) => arr.map(q => ({ ...q, theme })));

const shuffle = a => {
  const r = a.slice();
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
};

// 组卷：fixed 全要，再从必答池抽 required 道、自选池抽 optional 道。
// 方向里不够就退回全部同类题补；fixed 不受方向影响。
function composePaper() {
  const all = allQuestions();
  const chosen = all.filter(q => q.kind === 'fixed');
  const inTheme = q => ST.themes.includes(q.theme);
  const draw = (kind, n) => {
    if (!n) return;
    const pool = all.filter(q => (q.kind || 'optional') === kind && !chosen.includes(q));
    const prefer = pool.filter(inTheme);
    const source = prefer.length >= n ? prefer : pool;
    chosen.push(...shuffle(source).slice(0, Math.min(n, source.length)));
  };
  draw('required', CFG.required);
  draw('optional', CFG.optional);
  return shuffle(chosen);
}

function render() {
  if (ST.step === 'pick') return renderPick();
  if (ST.step === 'q') return renderQ();
  if (ST.step === 'result') return renderResult();
  if (ST.step === 'profile') return renderProfile();
  if (ST.step === 'done') return renderDone();
}

/* ---------- 1. 选方向（可多选） ---------- */
function renderPick() {
  ST.step = 'pick'; ST.themes = []; ST.paper = []; ST.idx = 0; ST.answers = {}; ST.score = 0; ST.passed = false;
  const fixedN = allQuestions().filter(q => q.kind === 'fixed').length;
  const est = CFG.optional + CFG.required + fixedN;
  const cfgText = cfgSynced
    ? `按站点后台当前设置：自选 ${CFG.optional} 道 + 必答 ${CFG.required} 道，及格 ${CFG.passScore} 分`
    : `没读到站点配置，按默认值：自选 ${CFG.optional} 道 + 必答 ${CFG.required} 道，及格 ${CFG.passScore} 分`;
  $app.innerHTML = `
    <div class="sim-head">
      <h1 style="margin:0">模拟注册 · 入站答题</h1>
      <span class="sim-badge">演示页</span>
    </div>
    <p class="muted">真实站里，新用户注册后要答一张卷子才能填资料。${cfgText}；演示题库里另有 ${fixedN} 道「必定出现」的示例题，预计 ${est} 道。这一页把流程演一遍：选方向 → 一题一题答 → 判分 → 填资料 → 完成。</p>
    <h2 style="margin-top:22px">先选方向（可多选）</h2>
    <p class="muted" style="margin-top:0">可以全选，也可以只挑一两类，或者只选一个；方向只决定自选题 / 必答题从哪几类里抽，难度一样（「必定出现」的题不受方向影响）。</p>
    <div class="theme-pick">
      ${Object.entries(THEMES).map(([k, t]) => `<button type="button" class="theme-card" data-theme="${esc(k)}" aria-pressed="false"><b>${esc(t.name)}</b><small>${esc(t.hint)}</small></button>`).join('')}
    </div>
    <p class="mini">已选 <b id="scount">0</b> 个方向　<button type="button" class="btn ghost small" id="sall">全选</button> <button type="button" class="btn ghost small" id="snone">清空</button></p>
    <p><button type="button" class="btn" id="sstart" disabled>开始答题</button></p>
`;
  const start = $app.querySelector('#sstart');
  const sync = () => {
    const set = new Set(ST.themes);
    $app.querySelector('#scount').textContent = set.size;
    start.disabled = set.size === 0;
    $app.querySelectorAll('[data-theme]').forEach(b => {
      const on = set.has(b.dataset.theme);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  };
  sync();
  $app.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => {
    const set = new Set(ST.themes);
    const k = b.dataset.theme;
    if (set.has(k)) set.delete(k); else set.add(k);
    ST.themes = Object.keys(THEMES).filter(x => set.has(x));
    sync();
  });
  $app.querySelector('#sall').onclick = () => { ST.themes = Object.keys(THEMES); sync(); };
  $app.querySelector('#snone').onclick = () => { ST.themes = []; sync(); };
  start.onclick = () => {
    if (!ST.themes.length) return;
    let paper = composePaper();
    if (!paper.length) paper = shuffle(allQuestions()).slice(0, Math.max(1, CFG.optional || 5));
    ST.paper = paper;
    ST.idx = 0; ST.answers = {}; ST.score = 0; ST.passed = false;
    ST.maxScore = paper.reduce((n, q) => n + (q.score || 1), 0);
    ST.passScore = Math.min(CFG.passScore, ST.maxScore);
    ST.step = 'q';
    render();
  };
}

/* ---------- 2. 一题一题 ---------- */
function renderQ() {
  ST.step = 'q';
  const q = ST.paper[ST.idx];
  const sel = ST.answers[ST.idx];
  const total = ST.paper.length;
  const last = ST.idx === total - 1;
  $app.innerHTML = `
    <div class="sim-head">
      <h1 style="margin:0">入站答题</h1>
      <span class="sim-badge">方向：${esc(themeName())}</span>
    </div>
    <p class="muted" style="margin-bottom:10px">及格 ${ST.passScore} 分（满分 ${ST.maxScore} 分）；做完一起判，不会的可以点「不知道，跳过」。</p>
    <div class="box quiz sim-q">
      <div class="quizbar">
        <span>第 <b>${ST.idx + 1}</b> / ${total} 题</span>
        <span class="dots">${Array.from({ length: total }, (_, i) => `<i class="${i < ST.idx ? 'done' : i === ST.idx ? 'cur' : ''}"></i>`).join('')}</span>
      </div>
      <div class="q">
        <div class="qh"><span class="qn">${ST.idx + 1}</span><span>${esc(q.q)}</span><span class="qmeta">${q.kind === 'fixed' ? '必定出现 · ' : q.kind === 'required' ? '必答 · ' : ''}${q.score || 1} 分</span></div>
        <div class="opts">${q.opts.map((o, i) => `<label class="opt"><input type="radio" name="opt" value="${i}" ${sel === i ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div>
        <p class="sim-hint">单选。</p>
      </div>
      <div class="gbtns">
        ${ST.idx > 0 ? '<button type="button" class="btn ghost" id="prev">上一题</button>' : ''}
        <button type="button" class="btn ghost" id="dunno">不知道，跳过</button>
        <button type="button" class="btn" id="next" ${sel !== undefined ? '' : 'disabled'}>${last ? '提交' : '下一题'}</button>
      </div>
    </div>`;
  const next = $app.querySelector('#next');
  $app.querySelectorAll('input[name=opt]').forEach(el => el.onchange = () => {
    ST.answers[ST.idx] = Number(el.value);
    next.disabled = false;
  });
  const prev = $app.querySelector('#prev');
  if (prev) prev.onclick = () => { ST.idx--; render(); };
  $app.querySelector('#dunno').onclick = () => {
    ST.answers[ST.idx] = -1;
    if (last) submit(); else { ST.idx++; render(); }
  };
  next.onclick = () => {
    if (ST.answers[ST.idx] === undefined) return;
    if (last) submit(); else { ST.idx++; render(); }
  };
}

function submit() {
  ST.score = ST.paper.reduce((n, q, i) => n + (ST.answers[i] === q.a ? (q.score || 1) : 0), 0);
  ST.passed = ST.score >= ST.passScore;
  ST.step = 'result';
  render();
}

/* ---------- 3. 判分 ---------- */
function renderResult() {
  ST.step = 'result';
  const correct = ST.paper.reduce((n, q, i) => n + (ST.answers[i] === q.a ? 1 : 0), 0);
  $app.innerHTML = `
    <div class="sim-head">
      <h1 style="margin:0">判分结果</h1>
      <span class="sim-badge">方向：${esc(themeName())}</span>
    </div>
    <div class="callout ${ST.passed ? 'good' : 'bad'}">
      <strong>${ST.passed
        ? `通过：${ST.score} / ${ST.maxScore} 分（答对 ${correct}/${ST.paper.length} 题）`
        : `差一点：${ST.score} / ${ST.maxScore} 分，及格要 ${ST.passScore} 分（答对 ${correct}/${ST.paper.length} 题）`}</strong>
      <p style="margin:4px 0 0">${ST.passed ? '真实站里，通过后会拿到一个准入令牌，接着去填资料。' : '真实站里可以换一组再试，方向和题量不变。'}</p>
    </div>
    <div class="sim-list">
      ${ST.paper.map((q, i) => {
        const got = ST.answers[i];
        const ok = got === q.a;
        const chosen = got === -1 || got === undefined ? '不知道' : q.opts[got];
        return `<div class="q ${ok ? 'yes' : 'no'}">
          <div class="qh"><span class="qn">${ok ? '✓' : '✗'}</span><span>${esc(q.q)}</span><span class="qmeta">${q.kind === 'fixed' ? '必定出现 · ' : q.kind === 'required' ? '必答 · ' : ''}${q.score || 1} 分</span></div>
          <p class="muted" style="margin:4px 0 0">你选了：${esc(chosen)}${ok ? '' : `　正确答案：<b>${esc(q.opts[q.a])}</b>`}</p>
          <p class="why">${esc(q.why)}</p>
          <p class="src">示例题 · 仅供演示</p>
        </div>`;
      }).join('')}
    </div>
    <div class="sim-foot">
      ${ST.passed
        ? '<button class="btn" id="tome">继续：模拟填资料</button><button class="btn ghost" id="again">再答一遍</button>'
        : '<button class="btn" id="again">换一组再试</button><button class="btn ghost" id="backpick">换个方向</button>'}
    </div>`;
  const again = $app.querySelector('#again');
  if (again) again.onclick = () => {
    if (!ST.passed) {
      const paper = composePaper();
      ST.paper = paper.length ? paper : shuffle(allQuestions()).slice(0, Math.max(1, CFG.optional || 5));
      ST.idx = 0; ST.answers = {}; ST.score = 0; ST.passed = false;
      ST.maxScore = ST.paper.reduce((n, q) => n + (q.score || 1), 0);
      ST.passScore = Math.min(CFG.passScore, ST.maxScore);
      ST.step = 'q'; render();
    } else renderPick();
  };
  const backpick = $app.querySelector('#backpick');
  if (backpick) backpick.onclick = () => renderPick();
  const tome = $app.querySelector('#tome');
  if (tome) tome.onclick = () => { ST.step = 'profile'; render(); };
}

/* ---------- 4. 模拟填资料 ---------- */
function renderProfile() {
  ST.step = 'profile';
  $app.innerHTML = `
    <div class="sim-head">
      <h1 style="margin:0">模拟填资料</h1>
      <span class="sim-badge">演示 · 不会保存</span>
    </div>
    <p class="muted">真实站里，通过答题后才轮到这一步；资料提交后还要人工审核，通过后才会出现在群岛。这里只是走个样子。</p>
    <form class="box sim-form" id="pf">
      <label>昵称 <b>*</b></label>
      <input type="text" id="nick" maxlength="20" placeholder="比如：小蓝">
      <label>城市（可选）</label>
      <input type="text" id="city" maxlength="20" placeholder="比如：上海">
      <label>一句话简介（可选）</label>
      <textarea id="bio" maxlength="200" placeholder="写点想让人知道的"></textarea>
      <div class="err" id="pe"></div>
      <div class="sim-foot">
        <button class="btn">完成模拟注册</button>
        <span class="sim-hint">点完也不会创建账号，数据不会离开这个页面</span>
      </div>
    </form>`;
  $app.querySelector('#pf').onsubmit = e => {
    e.preventDefault();
    const nick = $app.querySelector('#nick').value.trim();
    if (!nick) { $app.querySelector('#pe').textContent = '昵称是必填的（真实站里也一样）'; return; }
    ST.step = 'done';
    render();
  };
}

/* ---------- 5. 完成 ---------- */
function renderDone() {
  ST.step = 'done';
  $app.innerHTML = `
    <div class="sim-done">
      <div class="big">✅</div>
      <h1>模拟完成</h1>
      <p>你走完了「选方向 → 答题 → 填资料」的全流程（这一组 ${ST.paper.length} 题，${ST.score} / ${ST.maxScore} 分）。真实站里，资料会先进人工审核，通过后才会出现在群岛。</p>
      <p class="sim-hint">这只是演示：没有创建账号，填的内容一个字都没存下来。</p>
      <div class="sim-foot" style="justify-content:center;margin-top:18px">
        <a class="btn" href="/#/login">去真实注册 / 登录</a>
        <button class="btn ghost" id="again">再答一遍</button>
      </div>
    </div>`;
  $app.querySelector('#again').onclick = () => renderPick();
}

loadConfig().finally(render);
