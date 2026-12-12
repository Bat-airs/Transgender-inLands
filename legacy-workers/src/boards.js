// 板块定义：key 进 URL 和库，name 只给人看。
// 独立成模块，免得 posts.js 和 site.js 互相 import 成环。
// 顺序和名字只在这维护，/api/config 和后台筛选都读这一份。

// 默认 500 字；小说岛放宽到 1000，并允许带附件（类型见 posts.js 的 FILE_RULES）。
export const DEFAULT_MAX_CHARS = 500;

export const POST_BOARDS = [
  { key: 'med', name: '医疗' },
  { key: 'friend', name: '交友' },
  { key: 'makeup', name: '化妆' },
  { key: 'cute', name: '今天也很可爱呢' },
  { key: 'game', name: '游戏' },
  { key: 'novel', name: '小说岛', maxChars: 1000, files: true },
  { key: 'ops', name: '网站运营' },
  { key: 'sos', name: '紧急求助', alert: true, private: true },
];

export const BOARD_KEYS = new Set(POST_BOARDS.map(b => b.key));

// 紧急求助版：帖子只有发帖人和管理员能看。
export const CRISIS_BOARD = 'sos';
export const isCrisisBoard = k => k === CRISIS_BOARD;

export const boardName = k => (POST_BOARDS.find(b => b.key === k) || {}).name || '';
export const boardCfg = k => POST_BOARDS.find(b => b.key === k) || null;
export const boardMaxChars = k => (boardCfg(k) || {}).maxChars || DEFAULT_MAX_CHARS;
export const boardAllowsFiles = k => !!(boardCfg(k) || {}).files;
