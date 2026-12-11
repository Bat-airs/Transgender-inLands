export type ColorThemeId =
  | "auto"
  | "paper"
  | "github-light"
  | "catppuccin-latte"
  | "solarized-light"
  | "gruvbox-light"
  | "rose-dawn"
  | "one-light"
  | "mtf"
  | "github-dark"
  | "dracula"
  | "nord"
  | "catppuccin-mocha"
  | "tokyo-night"
  | "gruvbox-dark"
  | "rose-pine"
  | "solarized-dark"
  | "one-dark"
  | "mtf-night"
  | "zinc"
  | "high-contrast";

export type ResolvedColorThemeId = Exclude<ColorThemeId, "auto">;

/** 原版 9 种经典快捷外观（内部映射到 surface + geometry + largeType） */
export type SkinId =
  | "paper"
  | "flat"
  | "glass"
  | "acrylic"
  | "liquid"
  | "brutal"
  | "neon"
  | "calm"
  | "type";

/** 拆分后的表面材质层 */
export type SurfaceMaterialId =
  | "solid"
  | "glass"
  | "acrylic"
  | "specular"
  | "brutal"
  | "neon";

/** 拆分后的圆角与节奏造型层（Flat / Calm / Liquid 均可与任意材质自由混搭） */
export type GeometryStyleId =
  | "theme"
  | "flat"
  | "calm"
  | "liquid"
  | "sharp";

export type AuraSpeed = "off" | "slow" | "mid" | "fast";
export type BgPositionY = "top" | "center" | "bottom";
export type BgTextStyle = "" | "bold" | "glow";

export interface CustomBgConfig {
  src: string;
  dim: number;
  name: string;
  posy: BgPositionY;
  text: BgTextStyle;
}

export interface ThemePreferences {
  colorTheme: ColorThemeId;
  surface: SurfaceMaterialId;
  geometry: GeometryStyleId;
  largeType: boolean;
  aura: AuraSpeed;
  bg: CustomBgConfig;
}

export interface ColorThemeTokens {
  id: ResolvedColorThemeId;
  name: string;
  en: string;
  mode: "light" | "dark";
  /** 每套配色主题专属的默认卡片圆角（px） */
  defaultRadius: number;
  /** 每套配色主题专属的默认按钮圆角（px） */
  defaultButtonRadius: number;
  sw: readonly [string, string, string];
  paper: string;
  card: string;
  card2: string;
  ink: string;
  soft: string;
  faint: string;
  line: string;
  lineStrong: string;
  accent: string;
  accentInk: string;
  accentWeak: string;
  blue: string;
  ok: string;
  okBg: string;
  bad: string;
  badBg: string;
  warn: string;
  warnBg: string;
  shadow: string;
  scrim: string;
  hasTransFlagBar?: boolean;
}

export interface SurfaceDefinition {
  id: SurfaceMaterialId;
  name: string;
  hint: string;
  isGlassFamily?: boolean;
}

export interface GeometryDefinition {
  id: GeometryStyleId;
  name: string;
  radiusLabel: string;
  hint: string;
}

export interface SkinDefinition {
  id: SkinId;
  name: string;
  hint: string;
  surface: SurfaceMaterialId;
  geometry: GeometryStyleId;
  largeType?: boolean;
  isGlassFamily?: boolean;
}

export interface StyleComboPreset {
  id: string;
  name: string;
  tag: string;
  hint: string;
  surface: SurfaceMaterialId;
  geometry: GeometryStyleId;
  largeType?: boolean;
  /** 可选：若指定则会同时切换配色方案 */
  theme?: ResolvedColorThemeId;
  swatchGradient?: string;
}

export const TRANS_FLAG_GRADIENT =
  "linear-gradient(90deg, #5BCEFA 0 20%, #F5A9B8 20% 40%, #FFFFFF 40% 60%, #F5A9B8 60% 80%, #5BCEFA 80% 100%)";

export const COLOR_THEMES: readonly ColorThemeTokens[] = [
  {
    id: "paper",
    name: "暖纸",
    en: "Paper",
    mode: "light",
    defaultRadius: 10,
    defaultButtonRadius: 10,
    sw: ["#f6f2ea", "#a24b32", "#fffdf8"],
    paper: "#f6f2ea",
    card: "#fffdf8",
    card2: "#f4eee2",
    ink: "#211f1b",
    soft: "#6e675c",
    faint: "#9a9286",
    line: "#ddd5c6",
    lineStrong: "#c8bba8",
    accent: "#a24b32",
    accentInk: "#fff8f1",
    accentWeak: "#f4e4dc",
    blue: "#315f63",
    ok: "#2f6b3f",
    okBg: "#eaf5ee",
    bad: "#a3263a",
    badBg: "#fbebee",
    warn: "#8a5a2b",
    warnBg: "#fdf3e7",
    shadow: "rgba(35,30,24,0.14)",
    scrim: "rgba(35,33,29,0.38)",
  },
  {
    id: "github-light",
    name: "GitHub 浅色",
    en: "GitHub Light",
    mode: "light",
    defaultRadius: 8,
    defaultButtonRadius: 8,
    sw: ["#ffffff", "#0969da", "#f6f8fa"],
    paper: "#ffffff",
    card: "#ffffff",
    card2: "#f6f8fa",
    ink: "#1f2328",
    soft: "#59636e",
    faint: "#818b98",
    line: "#d1d9e0",
    lineStrong: "#b7c0c8",
    accent: "#0969da",
    accentInk: "#ffffff",
    accentWeak: "#ddf4ff",
    blue: "#0969da",
    ok: "#1a7f37",
    okBg: "#dafbe1",
    bad: "#cf222e",
    badBg: "#ffebe9",
    warn: "#9a6700",
    warnBg: "#fff8c5",
    shadow: "rgba(31,35,40,0.12)",
    scrim: "rgba(31,35,40,0.45)",
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin 拿铁",
    en: "Latte",
    mode: "light",
    defaultRadius: 14,
    defaultButtonRadius: 12,
    sw: ["#eff1f5", "#8839ef", "#ffffff"],
    paper: "#eff1f5",
    card: "#ffffff",
    card2: "#e6e9ef",
    ink: "#4c4f69",
    soft: "#63667a",
    faint: "#9ca0b0",
    line: "#ccd0da",
    lineStrong: "#acb0be",
    accent: "#8839ef",
    accentInk: "#ffffff",
    accentWeak: "#f2e7fb",
    blue: "#1e66f5",
    ok: "#40a02b",
    okBg: "#def3e2",
    bad: "#d20f39",
    badBg: "#fde5ea",
    warn: "#b26a00",
    warnBg: "#fdf0d9",
    shadow: "rgba(76,79,105,0.12)",
    scrim: "rgba(76,79,105,0.35)",
  },
  {
    id: "solarized-light",
    name: "Solarized 浅色",
    en: "Solarized Light",
    mode: "light",
    defaultRadius: 6,
    defaultButtonRadius: 6,
    sw: ["#fdf6e3", "#cb4b16", "#fffaf0"],
    paper: "#fdf6e3",
    card: "#fffaf0",
    card2: "#eee8d5",
    ink: "#073642",
    soft: "#586e75",
    faint: "#93a1a1",
    line: "#e5dcc3",
    lineStrong: "#d8cfb4",
    accent: "#cb4b16",
    accentInk: "#fdf6e3",
    accentWeak: "#f8e8cf",
    blue: "#268bd2",
    ok: "#859900",
    okBg: "#eef3cc",
    bad: "#ca2522",
    badBg: "#fbe4d6",
    warn: "#b58900",
    warnBg: "#fbf0c8",
    shadow: "rgba(7,54,66,0.12)",
    scrim: "rgba(7,54,66,0.35)",
  },
  {
    id: "gruvbox-light",
    name: "Gruvbox 浅色",
    en: "Gruvbox Light",
    mode: "light",
    defaultRadius: 6,
    defaultButtonRadius: 6,
    sw: ["#fbf1c7", "#af3a03", "#fff9dd"],
    paper: "#fbf1c7",
    card: "#fff9dd",
    card2: "#f2e5bc",
    ink: "#3c3836",
    soft: "#6e6259",
    faint: "#928374",
    line: "#e0cf9f",
    lineStrong: "#d5c4a1",
    accent: "#af3a03",
    accentInk: "#fbf1c7",
    accentWeak: "#f3e3b5",
    blue: "#076678",
    ok: "#79740e",
    okBg: "#e8e6b8",
    bad: "#9d0006",
    badBg: "#f6ddca",
    warn: "#b57614",
    warnBg: "#f5e6bd",
    shadow: "rgba(60,56,54,0.14)",
    scrim: "rgba(40,40,40,0.38)",
  },
  {
    id: "rose-dawn",
    name: "Rosé Pine 黎明",
    en: "Rosé Pine Dawn",
    mode: "light",
    defaultRadius: 16,
    defaultButtonRadius: 14,
    sw: ["#faf4ed", "#b8606e", "#fffaf3"],
    paper: "#faf4ed",
    card: "#fffaf3",
    card2: "#f2e9e1",
    ink: "#575279",
    soft: "#6a6683",
    faint: "#9893a5",
    line: "#e5dbd1",
    lineStrong: "#ddd0c3",
    accent: "#b8606e",
    accentInk: "#fffaf3",
    accentWeak: "#f6e6e1",
    blue: "#286983",
    ok: "#56949f",
    okBg: "#e3efef",
    bad: "#a14d65",
    badBg: "#f7e4e6",
    warn: "#b06f14",
    warnBg: "#fbf0dd",
    shadow: "rgba(87,82,121,0.12)",
    scrim: "rgba(87,82,121,0.35)",
  },
  {
    id: "one-light",
    name: "One Light",
    en: "One Light",
    mode: "light",
    defaultRadius: 10,
    defaultButtonRadius: 10,
    sw: ["#fafafa", "#4078f2", "#ffffff"],
    paper: "#fafafa",
    card: "#ffffff",
    card2: "#f0f0f1",
    ink: "#383a42",
    soft: "#696c77",
    faint: "#a0a1a7",
    line: "#e5e5e6",
    lineStrong: "#d0d0d2",
    accent: "#4078f2",
    accentInk: "#ffffff",
    accentWeak: "#e8eefc",
    blue: "#0184bc",
    ok: "#50a14f",
    okBg: "#e7f2e7",
    bad: "#cc2d1e",
    badBg: "#fce9e7",
    warn: "#c18401",
    warnBg: "#faf0d5",
    shadow: "rgba(56,58,66,0.12)",
    scrim: "rgba(56,58,66,0.35)",
  },
  {
    id: "mtf",
    name: "跨性别旗",
    en: "MtF Flag",
    mode: "light",
    defaultRadius: 16,
    defaultButtonRadius: 16,
    sw: ["#f7fbfd", "#f5a9b8", "#eef9fe"],
    paper: "#ffffff",
    card: "#ffffff",
    card2: "#eef9fe",
    ink: "#16323f",
    soft: "#47606d",
    faint: "#6f8794",
    line: "#d9e9f1",
    lineStrong: "#bdd7e3",
    accent: "#f5a9b8",
    accentInk: "#16323f",
    accentWeak: "#fdeef2",
    blue: "#145f92",
    ok: "#2f7d5f",
    okBg: "#e3f4ec",
    bad: "#c0392b",
    badBg: "#fdeae8",
    warn: "#9a6a12",
    warnBg: "#fbf1da",
    shadow: "rgba(31,79,102,0.12)",
    scrim: "rgba(20,50,66,0.4)",
    hasTransFlagBar: true,
  },
  {
    id: "github-dark",
    name: "GitHub 深色",
    en: "GitHub Dark",
    mode: "dark",
    defaultRadius: 8,
    defaultButtonRadius: 8,
    sw: ["#0d1117", "#1f6feb", "#161b22"],
    paper: "#0d1117",
    card: "#161b22",
    card2: "#21262d",
    ink: "#e6edf3",
    soft: "#9aa4b2",
    faint: "#6e7681",
    line: "#30363d",
    lineStrong: "#444c56",
    accent: "#1f6feb",
    accentInk: "#ffffff",
    accentWeak: "#132a48",
    blue: "#58a6ff",
    ok: "#3fb950",
    okBg: "#12261a",
    bad: "#f85149",
    badBg: "#2e1518",
    warn: "#d29922",
    warnBg: "#2b2512",
    shadow: "rgba(0,0,0,0.5)",
    scrim: "rgba(0,0,0,0.6)",
  },
  {
    id: "dracula",
    name: "Dracula",
    en: "Dracula",
    mode: "dark",
    defaultRadius: 12,
    defaultButtonRadius: 12,
    sw: ["#21222c", "#bd93f9", "#282a36"],
    paper: "#21222c",
    card: "#282a36",
    card2: "#343746",
    ink: "#f8f8f2",
    soft: "#b6bcd0",
    faint: "#6272a4",
    line: "#44475a",
    lineStrong: "#525568",
    accent: "#bd93f9",
    accentInk: "#21222c",
    accentWeak: "#332e4d",
    blue: "#8be9fd",
    ok: "#50fa7b",
    okBg: "#1f3a2c",
    bad: "#ff5555",
    badBg: "#3f2230",
    warn: "#ffb86c",
    warnBg: "#3a2c22",
    shadow: "rgba(0,0,0,0.45)",
    scrim: "rgba(0,0,0,0.6)",
  },
  {
    id: "nord",
    name: "Nord 极夜",
    en: "Nord",
    mode: "dark",
    defaultRadius: 10,
    defaultButtonRadius: 10,
    sw: ["#2e3440", "#88c0d0", "#3b4252"],
    paper: "#2e3440",
    card: "#3b4252",
    card2: "#434c5e",
    ink: "#eceff4",
    soft: "#b8c0cc",
    faint: "#7b8798",
    line: "#4c566a",
    lineStrong: "#5e6a80",
    accent: "#88c0d0",
    accentInk: "#2e3440",
    accentWeak: "#2f3f4a",
    blue: "#88c0d0",
    ok: "#a3be8c",
    okBg: "#2f3a30",
    bad: "#dea0a7",
    badBg: "#3d2a30",
    warn: "#ebcb8b",
    warnBg: "#3a3527",
    shadow: "rgba(0,0,0,0.4)",
    scrim: "rgba(0,0,0,0.55)",
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin 摩卡",
    en: "Mocha",
    mode: "dark",
    defaultRadius: 14,
    defaultButtonRadius: 12,
    sw: ["#181825", "#cba6f7", "#1e1e2e"],
    paper: "#181825",
    card: "#1e1e2e",
    card2: "#313244",
    ink: "#cdd6f4",
    soft: "#a6adc8",
    faint: "#7f849c",
    line: "#45475a",
    lineStrong: "#585b70",
    accent: "#cba6f7",
    accentInk: "#1e1e2e",
    accentWeak: "#2a2440",
    blue: "#89b4fa",
    ok: "#a6e3a1",
    okBg: "#1f2f22",
    bad: "#f38ba8",
    badBg: "#3a1f2a",
    warn: "#f9e2af",
    warnBg: "#352e1f",
    shadow: "rgba(0,0,0,0.4)",
    scrim: "rgba(0,0,0,0.55)",
  },
  {
    id: "tokyo-night",
    name: "东京夜",
    en: "Tokyo Night",
    mode: "dark",
    defaultRadius: 12,
    defaultButtonRadius: 10,
    sw: ["#16161e", "#7aa2f7", "#1a1b26"],
    paper: "#16161e",
    card: "#1a1b26",
    card2: "#24283b",
    ink: "#c0caf5",
    soft: "#a9b1d6",
    faint: "#565f89",
    line: "#2f3549",
    lineStrong: "#3b4261",
    accent: "#7aa2f7",
    accentInk: "#15161e",
    accentWeak: "#1f2a44",
    blue: "#7dcfff",
    ok: "#9ece6a",
    okBg: "#1f2f22",
    bad: "#f7768e",
    badBg: "#3a2030",
    warn: "#e0af68",
    warnBg: "#352c1e",
    shadow: "rgba(0,0,0,0.4)",
    scrim: "rgba(0,0,0,0.55)",
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox 深夜",
    en: "Gruvbox Dark",
    mode: "dark",
    defaultRadius: 6,
    defaultButtonRadius: 6,
    sw: ["#1d2021", "#fe8019", "#282828"],
    paper: "#1d2021",
    card: "#282828",
    card2: "#32302f",
    ink: "#ebdbb2",
    soft: "#bdae93",
    faint: "#928374",
    line: "#504945",
    lineStrong: "#665c54",
    accent: "#fe8019",
    accentInk: "#282828",
    accentWeak: "#3a2f22",
    blue: "#83a598",
    ok: "#b8bb26",
    okBg: "#2c301f",
    bad: "#fb5643",
    badBg: "#3a2220",
    warn: "#fabd2f",
    warnBg: "#35301f",
    shadow: "rgba(0,0,0,0.4)",
    scrim: "rgba(0,0,0,0.55)",
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    en: "Rosé Pine",
    mode: "dark",
    defaultRadius: 16,
    defaultButtonRadius: 14,
    sw: ["#191724", "#ebbcba", "#1f1d2e"],
    paper: "#191724",
    card: "#1f1d2e",
    card2: "#26233a",
    ink: "#e0def4",
    soft: "#908caa",
    faint: "#6e6a86",
    line: "#403d52",
    lineStrong: "#524f67",
    accent: "#ebbcba",
    accentInk: "#191724",
    accentWeak: "#2f2a3d",
    blue: "#9ccfd8",
    ok: "#9ccfd8",
    okBg: "#1f3033",
    bad: "#eb6f92",
    badBg: "#3a2632",
    warn: "#f6c177",
    warnBg: "#3a2f25",
    shadow: "rgba(0,0,0,0.45)",
    scrim: "rgba(0,0,0,0.6)",
  },
  {
    id: "solarized-dark",
    name: "Solarized 深色",
    en: "Solarized Dark",
    mode: "dark",
    defaultRadius: 6,
    defaultButtonRadius: 6,
    sw: ["#002b36", "#e05a20", "#073642"],
    paper: "#002b36",
    card: "#073642",
    card2: "#0e4050",
    ink: "#eee8d5",
    soft: "#93a1a1",
    faint: "#6c7b80",
    line: "#0e4b5a",
    lineStrong: "#1a5a6b",
    accent: "#e05a20",
    accentInk: "#fdf6e3",
    accentWeak: "#16333d",
    blue: "#268bd2",
    ok: "#859900",
    okBg: "#1c3326",
    bad: "#e87875",
    badBg: "#3a1f22",
    warn: "#b58900",
    warnBg: "#31301e",
    shadow: "rgba(0,0,0,0.4)",
    scrim: "rgba(0,0,0,0.55)",
  },
  {
    id: "one-dark",
    name: "One Dark",
    en: "One Dark",
    mode: "dark",
    defaultRadius: 10,
    defaultButtonRadius: 10,
    sw: ["#282c34", "#61afef", "#21252b"],
    paper: "#282c34",
    card: "#21252b",
    card2: "#2c313a",
    ink: "#abb2bf",
    soft: "#9aa1ad",
    faint: "#5c6370",
    line: "#3e4451",
    lineStrong: "#4b5263",
    accent: "#61afef",
    accentInk: "#21252b",
    accentWeak: "#223247",
    blue: "#56b6c2",
    ok: "#98c379",
    okBg: "#26321f",
    bad: "#e47d85",
    badBg: "#3a2429",
    warn: "#e5c07b",
    warnBg: "#35301f",
    shadow: "rgba(0,0,0,0.4)",
    scrim: "rgba(0,0,0,0.55)",
  },
  {
    id: "mtf-night",
    name: "跨性别旗 · 夜",
    en: "MtF Flag Night",
    mode: "dark",
    defaultRadius: 16,
    defaultButtonRadius: 16,
    sw: ["#0e1a23", "#f5a9b8", "#13222c"],
    paper: "#0e1a23",
    card: "#13222c",
    card2: "#1a2d39",
    ink: "#e8f4fa",
    soft: "#a3bcc9",
    faint: "#6f8b99",
    line: "#22394a",
    lineStrong: "#2e4b60",
    accent: "#f5a9b8",
    accentInk: "#13222c",
    accentWeak: "#2a1f28",
    blue: "#5bcfea",
    ok: "#7dd8b0",
    okBg: "#123228",
    bad: "#f0808f",
    badBg: "#331d24",
    warn: "#f2c66d",
    warnBg: "#2e2818",
    shadow: "rgba(0,0,0,0.45)",
    scrim: "rgba(0,0,0,0.6)",
    hasTransFlagBar: true,
  },
  {
    id: "zinc",
    name: "极简黑",
    en: "Zinc",
    mode: "dark",
    defaultRadius: 8,
    defaultButtonRadius: 8,
    sw: ["#09090b", "#fafafa", "#18181b"],
    paper: "#09090b",
    card: "#18181b",
    card2: "#27272a",
    ink: "#fafafa",
    soft: "#a1a1aa",
    faint: "#71717a",
    line: "#27272a",
    lineStrong: "#3f3f46",
    accent: "#fafafa",
    accentInk: "#18181b",
    accentWeak: "#27272a",
    blue: "#d4d4d8",
    ok: "#22c55e",
    okBg: "#12261b",
    bad: "#ef4444",
    badBg: "#2e1518",
    warn: "#facc15",
    warnBg: "#2b2512",
    shadow: "rgba(0,0,0,0.5)",
    scrim: "rgba(0,0,0,0.7)",
  },
  {
    id: "high-contrast",
    name: "高对比",
    en: "High Contrast",
    mode: "dark",
    defaultRadius: 4,
    defaultButtonRadius: 4,
    sw: ["#000000", "#ffd700", "#0a0a0a"],
    paper: "#000000",
    card: "#0a0a0a",
    card2: "#141414",
    ink: "#ffffff",
    soft: "#cfcfcf",
    faint: "#9a9a9a",
    line: "#666666",
    lineStrong: "#888888",
    accent: "#ffd700",
    accentInk: "#000000",
    accentWeak: "#2a2500",
    blue: "#66ccff",
    ok: "#00ff88",
    okBg: "#06281a",
    bad: "#ff4444",
    badBg: "#2e0a0a",
    warn: "#ffcc00",
    warnBg: "#2a2200",
    shadow: "rgba(0,0,0,0.7)",
    scrim: "rgba(0,0,0,0.8)",
  },
] as const;

export const COLOR_THEME_MAP: Record<ResolvedColorThemeId, ColorThemeTokens> = Object.fromEntries(
  COLOR_THEMES.map((t) => [t.id, t]),
) as Record<ResolvedColorThemeId, ColorThemeTokens>;

/** 独立拆出的表面材质 */
export const SURFACES: readonly SurfaceDefinition[] = [
  { id: "solid", name: "实色纸面", hint: "温润实色卡片，干净利落无模糊" },
  { id: "glass", name: "毛玻璃", hint: "半透明背景模糊 + 环境光晕", isGlassFamily: true },
  { id: "acrylic", name: "亚克力", hint: "重度磨砂 + 细腻颗粒，更扎实", isGlassFamily: true },
  { id: "specular", name: "高透镜面", hint: "高透光 + 顶部镜面高光边", isGlassFamily: true },
  { id: "brutal", name: "新粗野", hint: "粗黑描边 + 硬核投影" },
  { id: "neon", name: "霓虹", hint: "荧光描边 + 发光标题" },
] as const;

export const SURFACE_MAP: Record<SurfaceMaterialId, SurfaceDefinition> = Object.fromEntries(
  SURFACES.map((s) => [s.id, s]),
) as Record<SurfaceMaterialId, SurfaceDefinition>;

/** 独立拆出的圆角与节奏造型（Flat / Calm / Liquid 均可与亚克力 / 高透镜面自由搭配） */
export const GEOMETRIES: readonly GeometryDefinition[] = [
  { id: "theme", name: "随主题圆角", radiusLabel: "按配色", hint: "使用当前配色主题自带的专属圆角" },
  { id: "flat", name: "Flat 扁平", radiusLabel: "4px", hint: "小圆角 + 发丝线，克制紧致" },
  { id: "calm", name: "Calm 平静", radiusLabel: "16px", hint: "大留白、低对比柔边、宽松行距 1.85" },
  { id: "liquid", name: "Liquid 液态", radiusLabel: "20px / 胶囊", hint: "大圆角卡片 + 999px 全胶囊按钮与标签" },
  { id: "sharp", name: "Sharp 直角", radiusLabel: "0px", hint: "完全直角，利落硬朗" },
] as const;

export const GEOMETRY_MAP: Record<GeometryStyleId, GeometryDefinition> = Object.fromEntries(
  GEOMETRIES.map((g) => [g.id, g]),
) as Record<GeometryStyleId, GeometryDefinition>;

/** 原版 9 种经典快捷外观（保留完整兼容） */
export const SKINS: readonly SkinDefinition[] = [
  { id: "paper", name: "纸感", hint: "实色纸面 + 跟随主题圆角", surface: "solid", geometry: "theme" },
  { id: "flat", name: "扁平", hint: "实色 + 4px 小圆角发丝线", surface: "solid", geometry: "flat" },
  { id: "glass", name: "毛玻璃", hint: "半透明 + 背景模糊 + 环境光晕", surface: "glass", geometry: "theme", isGlassFamily: true },
  { id: "acrylic", name: "亚克力", hint: "重度磨砂 + 颗粒质感", surface: "acrylic", geometry: "theme", isGlassFamily: true },
  { id: "liquid", name: "液态玻璃", hint: "高透镜面 + 20px 大圆角胶囊", surface: "specular", geometry: "liquid", isGlassFamily: true },
  { id: "brutal", name: "新粗野", hint: "粗黑边 + 硬投影 + 直角", surface: "brutal", geometry: "sharp" },
  { id: "neon", name: "霓虹", hint: "荧光描边 + 发光标题", surface: "neon", geometry: "theme" },
  { id: "calm", name: "平静", hint: "低对比柔和面 + 16px + 宽行距", surface: "solid", geometry: "calm" },
  { id: "type", name: "大字", hint: "超大标题 + 紧排，靠字撑版面", surface: "solid", geometry: "theme", largeType: true },
] as const;

export const SKIN_MAP: Record<SkinId, SkinDefinition> = Object.fromEntries(
  SKINS.map((s) => [s.id, s]),
) as Record<SkinId, SkinDefinition>;

/** 成套配色 + 材质 + 造型预设（跨性别旗成套） */
export const COMBO_PRESETS: readonly StyleComboPreset[] = [
  {
    id: "mtf-liquid",
    name: "初霁浮樱",
    tag: "",
    theme: "mtf",
    surface: "specular",
    geometry: "liquid",
    hint: "雨后初晴的天蓝与淡樱，搭配高透光镜面与液态胶囊圆角",
    swatchGradient: TRANS_FLAG_GRADIENT,
  },
  {
    id: "mtf-night-liquid",
    name: "星海浮樱",
    tag: "",
    theme: "mtf-night",
    surface: "specular",
    geometry: "liquid",
    hint: "深海夜蓝映出柔粉星辉，高透光镜面在夜间浏览更护眼",
    swatchGradient: TRANS_FLAG_GRADIENT,
  },
] as const;

/** 新增：Flat / Calm / Liquid 造型 × 高透光镜面高光 / 亚克力 材质组合预设 */
export const STYLE_COMBOS: readonly StyleComboPreset[] = [
  {
    id: "flat-specular",
    name: "扁平 × 高透镜面",
    tag: "Flat (4px) + 高透光镜面",
    surface: "specular",
    geometry: "flat",
    hint: "4px 利落小圆角 + 高透光与镜面高光边",
  },
  {
    id: "flat-acrylic",
    name: "扁平 × 亚克力",
    tag: "Flat (4px) + 亚克力磨砂",
    surface: "acrylic",
    geometry: "flat",
    hint: "4px 利落小圆角 + 厚实亚克力重磨砂",
  },
  {
    id: "calm-specular",
    name: "平静 × 高透镜面",
    tag: "Calm (16px) + 高透光镜面",
    surface: "specular",
    geometry: "calm",
    hint: "16px 柔和舒展宽行距 + 高透光镜面高光边",
  },
  {
    id: "calm-acrylic",
    name: "平静 × 亚克力",
    tag: "Calm (16px) + 亚克力磨砂",
    surface: "acrylic",
    geometry: "calm",
    hint: "16px 低对比柔和留白 + 重磨砂亚克力",
  },
  {
    id: "liquid-specular",
    name: "液态 × 高透镜面",
    tag: "Liquid (20px 胶囊) + 高透光镜面",
    surface: "specular",
    geometry: "liquid",
    hint: "20px 大圆角与胶囊控件 + 高透光镜面高光边",
  },
  {
    id: "liquid-acrylic",
    name: "液态 × 亚克力",
    tag: "Liquid (20px 胶囊) + 亚克力磨砂",
    surface: "acrylic",
    geometry: "liquid",
    hint: "20px 大圆角与胶囊控件 + 磨砂亚克力颗粒",
  },
] as const;

export const AURA_OPTIONS: readonly { id: AuraSpeed; label: string }[] = [
  { id: "off", label: "关" },
  { id: "slow", label: "慢" },
  { id: "mid", label: "中" },
  { id: "fast", label: "快" },
] as const;

export const BG_DIM_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: "原图" },
  { value: 0.2, label: "微暗" },
  { value: 0.4, label: "中暗" },
  { value: 0.62, label: "深暗" },
] as const;

export const BG_POS_OPTIONS: readonly { id: BgPositionY; label: string }[] = [
  { id: "top", label: "上" },
  { id: "center", label: "中" },
  { id: "bottom", label: "下" },
] as const;

export const BG_TEXT_OPTIONS: readonly { id: BgTextStyle; label: string }[] = [
  { id: "", label: "关" },
  { id: "bold", label: "加粗" },
  { id: "glow", label: "荧光" },
] as const;

export const DEFAULT_CUSTOM_BG: CustomBgConfig = {
  src: "",
  dim: 0.2,
  name: "",
  posy: "center",
  text: "",
};

export const DEFAULT_THEME_PREFERENCES: ThemePreferences = {
  colorTheme: "github-light",
  surface: "solid",
  geometry: "theme",
  largeType: false,
  aura: "mid",
  bg: DEFAULT_CUSTOM_BG,
};

export function isGlassSurface(surface: SurfaceMaterialId): boolean {
  return surface === "glass" || surface === "acrylic" || surface === "specular";
}

export function isGlassSkin(skin: SkinId): boolean {
  return isGlassSurface(SKIN_MAP[skin].surface);
}

export function isValidColorThemeId(v: unknown): v is ColorThemeId {
  return v === "auto" || (typeof v === "string" && v in COLOR_THEME_MAP);
}

export function isValidSkinId(v: unknown): v is SkinId {
  return typeof v === "string" && v in SKIN_MAP;
}

export function isValidSurfaceId(v: unknown): v is SurfaceMaterialId {
  return typeof v === "string" && v in SURFACE_MAP;
}

export function isValidGeometryId(v: unknown): v is GeometryStyleId {
  return typeof v === "string" && v in GEOMETRY_MAP;
}

export function isValidAuraSpeed(v: unknown): v is AuraSpeed {
  return v === "off" || v === "slow" || v === "mid" || v === "fast";
}

export function resolveColorTheme(
  pref: ColorThemeId,
  systemPrefersDark: boolean,
): ColorThemeTokens {
  if (pref === "auto") {
    return COLOR_THEME_MAP[systemPrefersDark ? "github-dark" : "github-light"];
  }
  return COLOR_THEME_MAP[pref] ?? COLOR_THEME_MAP["github-light"];
}

export function resolveRadiusForGeometry(
  tokens: ColorThemeTokens,
  geometry: GeometryStyleId,
): { cardRadius: number; buttonRadius: number; chipRadius: number; inputRadius: number; listRadius: number } {
  switch (geometry) {
    case "sharp":
      return { cardRadius: 0, buttonRadius: 0, chipRadius: 0, inputRadius: 0, listRadius: 0 };
    case "flat":
      return { cardRadius: 4, buttonRadius: 4, chipRadius: 4, inputRadius: 4, listRadius: 4 };
    case "calm":
      return { cardRadius: 16, buttonRadius: 12, chipRadius: 999, inputRadius: 12, listRadius: 12 };
    case "liquid":
      return { cardRadius: 20, buttonRadius: 999, chipRadius: 999, inputRadius: 14, listRadius: 999 };
    case "theme":
    default: {
      const r = tokens.defaultRadius;
      const br = tokens.defaultButtonRadius;
      return {
        cardRadius: r,
        buttonRadius: br,
        chipRadius: r >= 14 ? 999 : Math.max(4, Math.min(10, r)),
        inputRadius: br,
        listRadius: Math.max(4, Math.min(14, r)),
      };
    }
  }
}

export function skinToParts(skin: SkinId): {
  surface: SurfaceMaterialId;
  geometry: GeometryStyleId;
  largeType: boolean;
} {
  const def = SKIN_MAP[skin] ?? SKIN_MAP.paper;
  return {
    surface: def.surface,
    geometry: def.geometry,
    largeType: Boolean(def.largeType),
  };
}
