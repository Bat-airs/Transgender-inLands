import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;
import { keyframes } from "@emotion/react";
import { Box, CssBaseline, GlobalStyles, ThemeProvider, alpha } from "@mui/material";
import { createWorkspaceTheme, type ThemeMode } from "./create-theme";
import {
  DEFAULT_CUSTOM_BG,
  DEFAULT_THEME_PREFERENCES,
  isGlassSurface,
  isValidAuraSpeed,
  isValidColorThemeId,
  isValidGeometryId,
  isValidSkinId,
  isValidSurfaceId,
  resolveColorTheme,
  skinToParts,
  type AuraSpeed,
  type ColorThemeId,
  type ColorThemeTokens,
  type CustomBgConfig,
  type GeometryStyleId,
  type SkinId,
  type StyleComboPreset,
  type SurfaceMaterialId,
  type ThemePreferences,
} from "./presets";

const KEY_THEME = "tr-theme";
const KEY_SKIN = "tr-skin";
const KEY_SURFACE = "tr-surface";
const KEY_GEOMETRY = "tr-geometry";
const KEY_LARGE_TYPE = "tr-large-type";
const KEY_AURA = "tr-aura";
const KEY_BG = "tr-bg";
const LEGACY_MODE_KEY = "inlands:theme-mode";

const auraA = keyframes`
  from { transform: translate3d(0, 0, 0) scale(1); }
  to   { transform: translate3d(11vmax, 8vmax, 0) scale(1.18); }
`;
const auraB = keyframes`
  from { transform: translate3d(0, 0, 0) scale(1.08); }
  to   { transform: translate3d(-10vmax, 9vmax, 0) scale(1); }
`;
const auraC = keyframes`
  from { transform: translate3d(0, 0, 0) scale(1.12); }
  to   { transform: translate3d(10vmax, -9vmax, 0) scale(1); }
`;
const auraD = keyframes`
  from { transform: translate3d(0, 0, 0) scale(1); }
  to   { transform: translate3d(-11vmax, -7vmax, 0) scale(1.18); }
`;

function readStoredPreferences(): ThemePreferences {
  try {
    let colorTheme: ColorThemeId = DEFAULT_THEME_PREFERENCES.colorTheme;
    const savedTheme = window.localStorage.getItem(KEY_THEME);
    if (isValidColorThemeId(savedTheme)) {
      colorTheme = savedTheme;
    } else {
      const legacy = window.localStorage.getItem(LEGACY_MODE_KEY);
      if (legacy === "dark") colorTheme = "github-dark";
      else if (legacy === "light") colorTheme = "github-light";
      else if (/MtfInlandsAndroid|Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || "")) {
        // 手机 / 套壳首次进入默认 mtf-night 深色，与站点夜间设计一致
        colorTheme = "mtf-night";
      }
    }

    let surface: SurfaceMaterialId = DEFAULT_THEME_PREFERENCES.surface;
    let geometry: GeometryStyleId = DEFAULT_THEME_PREFERENCES.geometry;
    let largeType = DEFAULT_THEME_PREFERENCES.largeType;

    const savedSurface = window.localStorage.getItem(KEY_SURFACE);
    const savedGeometry = window.localStorage.getItem(KEY_GEOMETRY);
    const savedLargeType = window.localStorage.getItem(KEY_LARGE_TYPE);
    const savedLegacySkin = window.localStorage.getItem(KEY_SKIN);

    if (isValidSurfaceId(savedSurface) || isValidGeometryId(savedGeometry)) {
      if (isValidSurfaceId(savedSurface)) surface = savedSurface;
      if (isValidGeometryId(savedGeometry)) geometry = savedGeometry;
      if (savedLargeType === "1") largeType = true;
    } else if (isValidSkinId(savedLegacySkin)) {
      const parts = skinToParts(savedLegacySkin);
      surface = parts.surface;
      geometry = parts.geometry;
      largeType = parts.largeType;
    }

    const savedAura = window.localStorage.getItem(KEY_AURA);
    const aura: AuraSpeed = isValidAuraSpeed(savedAura)
      ? savedAura
      : DEFAULT_THEME_PREFERENCES.aura;

    let bg: CustomBgConfig = DEFAULT_CUSTOM_BG;
    const rawBg = window.localStorage.getItem(KEY_BG);
    if (rawBg) {
      const parsed = JSON.parse(rawBg) as Partial<CustomBgConfig> | null;
      if (parsed && typeof parsed.src === "string" && parsed.src) {
        bg = {
          src: parsed.src,
          dim: typeof parsed.dim === "number" ? parsed.dim : 0.2,
          name: typeof parsed.name === "string" ? parsed.name : "",
          posy:
            parsed.posy === "top" || parsed.posy === "bottom" ? parsed.posy : "center",
          text:
            parsed.text === "bold" || parsed.text === "glow" ? parsed.text : "",
        };
      }
    }

    return { colorTheme, surface, geometry, largeType, aura, bg };
  } catch {
    return DEFAULT_THEME_PREFERENCES;
  }
}

export interface WorkspaceThemeContextValue {
  prefs: ThemePreferences;
  resolvedTokens: ColorThemeTokens;
  themeMode: ThemeMode;
  reducedMotion: boolean;
  bgHint: string;
  setColorTheme: (id: ColorThemeId) => void;
  setSurface: (id: SurfaceMaterialId) => void;
  setGeometry: (id: GeometryStyleId) => void;
  setLargeType: (enabled: boolean) => void;
  applySkin: (id: SkinId) => void;
  setAura: (speed: AuraSpeed) => void;
  applyPreset: (preset: StyleComboPreset) => void;
  updateBg: (patch: Partial<CustomBgConfig>) => void;
  clearBg: () => void;
  uploadBgFile: (file: File) => void;
  toggleLightDark: () => void;
}

const WorkspaceThemeContext = createContext<WorkspaceThemeContextValue | null>(null);

export function useWorkspaceTheme(): WorkspaceThemeContextValue {
  const ctx = useContext(WorkspaceThemeContext);
  if (!ctx) {
    throw new Error("useWorkspaceTheme must be used within WorkspaceThemeProvider");
  }
  return ctx;
}

function AmbientAuraLayer({
  tokens,
  surface,
  aura,
  reducedMotion,
}: {
  tokens: ColorThemeTokens;
  surface: SurfaceMaterialId;
  aura: AuraSpeed;
  reducedMotion: boolean;
}) {
  if (!isGlassSurface(surface) || aura === "off" || tokens.id === "high-contrast") {
    return null;
  }

  const durations: readonly [string, string, string, string] =
    aura === "slow"
      ? ["22s", "25s", "28s", "32s"]
      : aura === "fast"
        ? ["7s", "8s", "9s", "11s"]
        : ["12s", "14s", "16s", "19s"];

  const blobBase = {
    position: "absolute" as const,
    width: "72vmax",
    height: "72vmax",
    borderRadius: "50%",
    opacity: 0.5,
    willChange: "transform",
    backfaceVisibility: "hidden" as const,
  };

  return (
    <Box
      aria-hidden="true"
      sx={{
        position: "fixed",
        inset: 0,
        zIndex: -1,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      <Box
        sx={{
          ...blobBase,
          left: "-18vmax",
          top: "-20vmax",
          background: `radial-gradient(closest-side, ${alpha(tokens.accent, 0.56)}, transparent 72%)`,
          animation: reducedMotion
            ? "none"
            : `${auraA} ${durations[0]} ease-in-out infinite alternate`,
        }}
      />
      <Box
        sx={{
          ...blobBase,
          right: "-20vmax",
          top: "-16vmax",
          background: `radial-gradient(closest-side, ${alpha(tokens.blue, 0.5)}, transparent 72%)`,
          animation: reducedMotion
            ? "none"
            : `${auraB} ${durations[1]} ease-in-out infinite alternate`,
        }}
      />
      <Box
        sx={{
          ...blobBase,
          left: "-14vmax",
          bottom: "-26vmax",
          background: `radial-gradient(closest-side, ${alpha(tokens.accent, 0.42)}, transparent 74%)`,
          animation: reducedMotion
            ? "none"
            : `${auraC} ${durations[2]} ease-in-out infinite alternate`,
        }}
      />
      <Box
        sx={{
          ...blobBase,
          right: "-16vmax",
          bottom: "-22vmax",
          background: `radial-gradient(closest-side, ${alpha(tokens.blue, 0.38)}, transparent 74%)`,
          animation: reducedMotion
            ? "none"
            : `${auraD} ${durations[3]} ease-in-out infinite alternate`,
        }}
      />
    </Box>
  );
}

export function WorkspaceThemeProvider({
  reducedMotion,
  children,
}: {
  reducedMotion: boolean;
  children: ReactNode;
}) {
  const [prefs, setPrefs] = useState<ThemePreferences>(DEFAULT_THEME_PREFERENCES);
  const [systemDark, setSystemDark] = useState(false);
  const [themeReady, setThemeReady] = useState(false);
  const [bgHint, setBgHint] = useState("只保存在当前浏览器本地，不会上传服务器");

  useIsomorphicLayoutEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    setPrefs(readStoredPreferences());
    setThemeReady(true);

    const onMedia = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onMedia);

    const onStorage = (e: StorageEvent) => {
      if (
        e.key === KEY_THEME ||
        e.key === KEY_SKIN ||
        e.key === KEY_SURFACE ||
        e.key === KEY_GEOMETRY ||
        e.key === KEY_LARGE_TYPE ||
        e.key === KEY_AURA ||
        e.key === KEY_BG
      ) {
        setPrefs(readStoredPreferences());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      mq.removeEventListener("change", onMedia);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // 在真实主题的 Emotion CSS 通过 useInsertionEffect 同步写入 <head> 后，
  // 立即解除首屏水合隐藏，让用户直接看到完整渲染的自定义主题（无 FOUC、无主题突变）。
  useIsomorphicLayoutEffect(() => {
    if (!themeReady) return;
    const win = window as unknown as { __inlandsRevealTimer?: number };
    if (win.__inlandsRevealTimer) {
      window.clearTimeout(win.__inlandsRevealTimer);
      delete win.__inlandsRevealTimer;
    }
    document.documentElement.removeAttribute("data-ssr-hydrating");
    document.documentElement.style.removeProperty("background-color");
    document.documentElement.style.removeProperty("color-scheme");
  }, [themeReady]);

  const resolvedTokens = useMemo(
    () => resolveColorTheme(prefs.colorTheme, systemDark),
    [prefs.colorTheme, systemDark],
  );

  const muiTheme = useMemo(
    () =>
      createWorkspaceTheme({
        colorThemeId: resolvedTokens.id,
        surface: prefs.surface,
        geometry: prefs.geometry,
        largeType: prefs.largeType,
        reducedMotion,
        customBg: prefs.bg,
      }),
    [resolvedTokens.id, prefs.surface, prefs.geometry, prefs.largeType, reducedMotion, prefs.bg],
  );

  const setColorTheme = useCallback((id: ColorThemeId) => {
    if (!isValidColorThemeId(id)) return;
    setPrefs((prev) => ({ ...prev, colorTheme: id }));
    try {
      window.localStorage.setItem(KEY_THEME, id);
    } catch {
      // ignore
    }
  }, []);

  const setSurface = useCallback((id: SurfaceMaterialId) => {
    if (!isValidSurfaceId(id)) return;
    setPrefs((prev) => ({ ...prev, surface: id }));
    try {
      window.localStorage.setItem(KEY_SURFACE, id);
    } catch {
      // ignore
    }
  }, []);

  const setGeometry = useCallback((id: GeometryStyleId) => {
    if (!isValidGeometryId(id)) return;
    setPrefs((prev) => ({ ...prev, geometry: id }));
    try {
      window.localStorage.setItem(KEY_GEOMETRY, id);
    } catch {
      // ignore
    }
  }, []);

  const setLargeType = useCallback((enabled: boolean) => {
    setPrefs((prev) => ({ ...prev, largeType: enabled }));
    try {
      window.localStorage.setItem(KEY_LARGE_TYPE, enabled ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const applySkin = useCallback((id: SkinId) => {
    if (!isValidSkinId(id)) return;
    const parts = skinToParts(id);
    setPrefs((prev) => ({
      ...prev,
      surface: parts.surface,
      geometry: parts.geometry,
      largeType: parts.largeType,
    }));
    try {
      window.localStorage.setItem(KEY_SKIN, id);
      window.localStorage.setItem(KEY_SURFACE, parts.surface);
      window.localStorage.setItem(KEY_GEOMETRY, parts.geometry);
      window.localStorage.setItem(KEY_LARGE_TYPE, parts.largeType ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const setAura = useCallback((speed: AuraSpeed) => {
    if (!isValidAuraSpeed(speed)) return;
    setPrefs((prev) => ({ ...prev, aura: speed }));
    try {
      window.localStorage.setItem(KEY_AURA, speed);
    } catch {
      // ignore
    }
  }, []);

  const applyPreset = useCallback((preset: StyleComboPreset) => {
    setPrefs((prev) => ({
      ...prev,
      ...(preset.theme ? { colorTheme: preset.theme } : {}),
      surface: preset.surface,
      geometry: preset.geometry,
      largeType: Boolean(preset.largeType),
    }));
    try {
      if (preset.theme) window.localStorage.setItem(KEY_THEME, preset.theme);
      window.localStorage.setItem(KEY_SURFACE, preset.surface);
      window.localStorage.setItem(KEY_GEOMETRY, preset.geometry);
      window.localStorage.setItem(KEY_LARGE_TYPE, preset.largeType ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const updateBg = useCallback((patch: Partial<CustomBgConfig>) => {
    setPrefs((prev) => {
      const nextBg: CustomBgConfig = { ...prev.bg, ...patch };
      try {
        if (nextBg.src) {
          window.localStorage.setItem(KEY_BG, JSON.stringify({ v: 1, ...nextBg }));
          setBgHint(
            nextBg.name
              ? `当前背景：${nextBg.name}（仅本地存储）`
              : "只保存在当前浏览器本地，不会上传服务器",
          );
        } else {
          window.localStorage.removeItem(KEY_BG);
          setBgHint("只保存在当前浏览器本地，不会上传服务器");
        }
      } catch {
        setBgHint("图片体积超出浏览器本地配额：本次生效，刷新后将重置");
      }
      return { ...prev, bg: nextBg };
    });
  }, []);

  const clearBg = useCallback(() => {
    setPrefs((prev) => ({ ...prev, bg: DEFAULT_CUSTOM_BG }));
    try {
      window.localStorage.removeItem(KEY_BG);
    } catch {
      // ignore
    }
    setBgHint("只保存在当前浏览器本地，不会上传服务器");
  }, []);

  const uploadBgFile = useCallback(
    (file: File) => {
      if (!file.type.startsWith("image/")) {
        setBgHint("请选择图片文件");
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        setBgHint(`图片过大（${Math.round(file.size / 1048576)}MB），请换 12MB 以内的图片`);
        return;
      }
      setBgHint("正在本地压缩处理…");
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxSide = 2000;
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          const ratio = Math.min(1, maxSide / Math.max(w, h));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(w * ratio));
          canvas.height = Math.max(1, Math.round(h * ratio));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          }
          let dataUrl = typeof reader.result === "string" ? reader.result : "";
          try {
            dataUrl = canvas.toDataURL("image/jpeg", 0.84);
          } catch {
            // fallback
          }
          updateBg({
            src: dataUrl,
            name: `${file.name || "本地图片"} · ${canvas.width}×${canvas.height}`,
          });
        };
        img.onerror = () => setBgHint("这张图片无法读取，请换一张试试");
        img.src = typeof reader.result === "string" ? reader.result : "";
      };
      reader.onerror = () => setBgHint("读取文件失败，请重试");
      reader.readAsDataURL(file);
    },
    [updateBg],
  );

  const toggleLightDark = useCallback(() => {
    const isCurrentlyDark = resolvedTokens.mode === "dark";
    let next: ColorThemeId = isCurrentlyDark ? "github-light" : "github-dark";
    if (resolvedTokens.id === "mtf") next = "mtf-night";
    else if (resolvedTokens.id === "mtf-night") next = "mtf";
    else if (resolvedTokens.id === "catppuccin-latte") next = "catppuccin-mocha";
    else if (resolvedTokens.id === "catppuccin-mocha") next = "catppuccin-latte";
    else if (resolvedTokens.id === "solarized-light") next = "solarized-dark";
    else if (resolvedTokens.id === "solarized-dark") next = "solarized-light";
    else if (resolvedTokens.id === "gruvbox-light") next = "gruvbox-dark";
    else if (resolvedTokens.id === "gruvbox-dark") next = "gruvbox-light";
    else if (resolvedTokens.id === "rose-dawn") next = "rose-pine";
    else if (resolvedTokens.id === "rose-pine") next = "rose-dawn";
    else if (resolvedTokens.id === "one-light") next = "one-dark";
    else if (resolvedTokens.id === "one-dark") next = "one-light";
    setColorTheme(next);
  }, [resolvedTokens.id, resolvedTokens.mode, setColorTheme]);

  const value = useMemo<WorkspaceThemeContextValue>(
    () => ({
      prefs,
      resolvedTokens,
      themeMode: resolvedTokens.mode,
      reducedMotion,
      bgHint,
      setColorTheme,
      setSurface,
      setGeometry,
      setLargeType,
      applySkin,
      setAura,
      applyPreset,
      updateBg,
      clearBg,
      uploadBgFile,
      toggleLightDark,
    }),
    [
      prefs,
      resolvedTokens,
      reducedMotion,
      bgHint,
      setColorTheme,
      setSurface,
      setGeometry,
      setLargeType,
      applySkin,
      setAura,
      applyPreset,
      updateBg,
      clearBg,
      uploadBgFile,
      toggleLightDark,
    ],
  );

  return (
    <WorkspaceThemeContext.Provider value={value}>
      <ThemeProvider theme={muiTheme}>
        <CssBaseline />
        {isGlassSurface(prefs.surface) && (
          <GlobalStyles
            styles={{
              "@media (prefers-reduced-transparency: reduce)": {
                "body::before": { display: "none" },
              },
            }}
          />
        )}
        <AmbientAuraLayer
          tokens={resolvedTokens}
          surface={prefs.surface}
          aura={prefs.aura}
          reducedMotion={reducedMotion}
        />
        {children}
      </ThemeProvider>
    </WorkspaceThemeContext.Provider>
  );
}
