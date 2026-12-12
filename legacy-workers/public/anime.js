'use strict';
/* 二次元区（/#/anime）。跨性别 / 变装角色小档案，编辑口径，不是官方设定。
   「怎么读」那几句写的是社区常见解读，不是排名。 */

const ANIME_CATS = [
  { key: 'crossf', label: '跨女' },
  { key: 'crossm', label: '跨男' },
  { key: 'ambiguous', label: '性别不明' },
  { key: 'cd', label: '伪娘·变装（对照）' },
];
const ANIME_CAT_LABEL = Object.fromEntries(ANIME_CATS.map(c => [c.key, c.label]));

const ANIME_CHARS = [
  {
    cat: 'crossf', name: '二鸟修一', orig: '二鳥修一（にとり しゅういち）',
    work: '《放浪男孩》（放浪息子）',
    desc: '小学五年级的男孩，一直藏着「想成为女孩子」的心愿；转学后遇见想成为男孩的高槻佳乃，两个人的秘密互相照亮了对方的性别探索。漫画从小学写到高中，是少有的、认真处理性别认同与青春期的长篇作品。',
    read: '这部几乎不需要「解读」——性别认同就是主线。修一与佳乃互为镜像：一个跨女，一个跨男。',
  },
  {
    cat: 'crossf', name: '晓山瑞希', orig: '暁山瑞希（あきやま みずき）',
    work: '《世界计划 缤纷舞台！ feat. 初音未来》',
    desc: '官网角色资料里性别一栏是「？」，25 时 Nightcord 的成员，喜欢可爱的东西，以女性形象生活。剧情里没有一句明确的自我性别声明，但自拍、出柜、镜子、蝴蝶结这些段落被大量读者读成跨女叙事。',
    read: '英文社区几乎默认跨女，国服社区长期由「糖男论」主导——站里那篇《晓山瑞希的性别认同研究》就是在争这件事。官方两头吃：「性别：？」不等于官方盖章。',
  },
  {
    cat: 'crossf', name: '绪山真寻', orig: '緒山まひろ（おやま まひろ）',
    work: '《别当欧尼酱了！》（お兄ちゃんはおしまい！）',
    desc: '家里蹲的成年男性，被妹妹用药物变成初中女生，被迫重新上学生活。性转是剧情前提，故事重心是「以女孩身份重新活一遍」的日常；认同不是一步到位，而是慢慢适应。',
    read: '严格说是 TS（性转）题材，主角没有跨性别宣言；但原作后段真寻自己选择「以女孩子的身份活下去」——这在性转喜剧里相当罕见，也因此常被读作 egg / 跨女经验的隐喻。归在「跨女解读」，不当作官方设定。',
  },
  {
    cat: 'crossm', name: '高槻佳乃', orig: '高槻よしの（たかつき よしの）',
    work: '《放浪男孩》（放浪息子）',
    desc: '想成为男生的女孩，穿哥哥的旧制服、被女生叫「高槻老弟」；青春期对身体的变化（生理痛、胸部发育）感到强烈违和。',
    read: '与修一对称的跨男视角；作品里还有跨性别成年角色（酒吧老板）作对照，是少数同时写跨女与跨男的动画。',
  },
  {
    cat: 'ambiguous', name: '木下秀吉', orig: '木下秀吉（きのした ひでよし）',
    work: '《笨蛋、测验、召唤兽》',
    desc: '外表可爱到被误认成女生，官方设定是「秀吉的性别就是秀吉」；双胞胎姐姐是女生。本质是搞笑梗，不是跨性别角色。',
    read: '这里当「性别不明的流行梗」样本：它让「只有男女两种」显得可笑，但也常被拿来搪塞真正的性别认同讨论——梗可以玩，别当答案。',
  },
  {
    cat: 'cd', name: '阿斯托尔福', orig: 'アストルフォ（Astolfo）',
    work: '《Fate/Apocrypha》《Fate/Grand Order》',
    desc: '查理曼十二勇士之一，男性，穿女装、气质可爱到成为「伪娘」代表角色之一。',
    read: '伪娘 ≠ 跨女：他的性别认同是男性，女装是表达。这正是那篇瑞希研究反复强调的区分。',
  },
  {
    cat: 'cd', name: '神崎日照', orig: '神崎日照（かんざき ひでり）',
    work: '《Blend S》',
    desc: '男高中生，梦想当偶像，在主题咖啡店以女仆装打工，卖点是「画女硬说男」的反差。',
    read: '变装题材；和跨女角色的差别在有没有写性别焦虑与认同——日照的「可爱」是表演，不是身份。',
  },
  {
    cat: 'cd', name: '宫小路瑞穗', orig: '宮小路瑞穂（みやのこうじ みずほ）',
    work: '《少女爱上姐姐》（処女はお姉さまに恋してる）',
    desc: '被迫转到女子学园、以女装身份读书的男主角，「伪娘」系作品的开山代表之一。',
    read: '变装喜剧，性别认同仍是男性；它影响了一代伪娘题材，但不能当跨女范例。',
  },
  {
    cat: 'cd', name: '鲤渊藏之介', orig: '鯉淵蔵之介（こいぶち くらのすけ）',
    work: '《海月姬》（海月姫）',
    desc: '美少年大学生，因为母亲热爱礼服而对女装产生兴趣，希望进时尚界；在作品里化名「藏子」混进天水馆。',
    read: '女装男子，更接近「性别表达的越界」；作品没有把他写成跨女，但也没有嘲弄——表达和认同是两件事。',
  },
];

let animeCat = 'all';

function viewAnime() {
  const counts = {};
  for (const c of ANIME_CHARS) counts[c.cat] = (counts[c.cat] || 0) + 1;
  $app.innerHTML = `
    <h1>一部分作品</h1>
    <p class="muted">二次元里的跨性别角色，比「伪娘」梗里多得多。</p>
    <div class="notice calm">
      先把三件事分开：<b>性别认同</b>（我是谁）、<b>性别表达</b>（我怎么打扮）、<b>生理/指派性别</b>（出生时被怎么标）。
      跨女是认同为女性的人；伪娘 / 男娘 / 画女硬说男是表达层面的说法，默认认同仍是男性。<b>跨女 ≠ 伪娘</b>——
      这也是站里那篇《晓山瑞希的性别认同研究》反复强调的。
    </div>
    <p class="muted">下面按「编辑口径」分四类，每张卡都写了「怎么读」：标的是社区常见解读，不是官方设定。同一个角色可以有不同读法，别把单一解读当权威。</p>
    <div class="filters" id="anime-chips">
      <button class="chip${animeCat === 'all' ? ' on' : ''}" data-cat="all">全部 ${ANIME_CHARS.length}</button>
      ${ANIME_CATS.map(c => `<button class="chip${animeCat === c.key ? ' on' : ''}" data-cat="${c.key}">${esc(c.label)} ${counts[c.key] || 0}</button>`).join('')}
    </div>
    <div class="anime-grid" id="anime-grid"></div>
    <div class="anime-note">
      <h2>关于这份名单</h2>
      <ul>
        <li><b>口径</b>：区分「性别认同 / 性别表达 / 生理指派」；跨女 ≠ 伪娘。名单里的「跨女解读」「性转」都标了，不混在一起。</li>
        <li><b>官方模糊 ≠ 官方设定</b>：像晓山瑞希这种「性别：？」，是官方留给读者解读的空间；任何单一解读（包括跨女论）都不该自称唯一权威。</li>
        <li><b>参考</b>：彩虹糖梦工厂《晓山瑞希的性别认同研究》（2026）；《放浪男孩》原作与动画；各角色资料以官方与百科为准。</li>
        <li>二次元区只做作品与角色资料，不是交友区；想聊去<a href="#/feed">广场</a>，想认识人回<a href="#/">群岛</a>。</li>
      </ul>
    </div>`;
  $app.querySelectorAll('#anime-chips .chip').forEach(b => b.onclick = () => {
    animeCat = b.dataset.cat;
    $app.querySelectorAll('#anime-chips .chip').forEach(x => x.classList.toggle('on', x === b));
    renderAnimeGrid();
  });
  renderAnimeGrid();
}

function renderAnimeGrid() {
  const list = ANIME_CHARS.filter(c => animeCat === 'all' || c.cat === animeCat);
  const grid = document.getElementById('anime-grid');
  if (!grid) return;
  grid.innerHTML = list.map(c => `
    <article class="anime-card">
      <div class="ac-head">
        <span class="ac-name">${esc(c.name)}</span>
        <span class="ac-orig">${esc(c.orig)}</span>
        <span class="ac-tags"><i>${esc(ANIME_CAT_LABEL[c.cat])}</i></span>
      </div>
      <div class="ac-work">${esc(c.work)}</div>
      <p class="ac-desc">${esc(c.desc)}</p>
      <p class="ac-read"><b>怎么读：</b>${esc(c.read)}</p>
    </article>`).join('');
}
