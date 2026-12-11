import { alpha, createTheme, type Theme } from "@mui/material/styles";
import {
  COLOR_THEME_MAP,
  DEFAULT_CUSTOM_BG,
  TRANS_FLAG_GRADIENT,
  isGlassSurface,
  resolveRadiusForGeometry,
  skinToParts,
  type ColorThemeTokens,
  type CustomBgConfig,
  type GeometryStyleId,
  type ResolvedColorThemeId,
  type SkinId,
  type SurfaceMaterialId,
} from "./presets";

export type ThemeMode = "light" | "dark";

export interface WorkspaceThemeOptions {
  colorThemeId?: ResolvedColorThemeId;
  /** 可传拆分后的 surface + geometry + largeType，也可传兼容的经典 skin */
  surface?: SurfaceMaterialId;
  geometry?: GeometryStyleId;
  largeType?: boolean;
  skin?: SkinId;
  reducedMotion?: boolean;
  customBg?: CustomBgConfig;
  /** 仅用于局部预览卡片，避免修改全局 body / html 样式 */
  previewOnly?: boolean;
}

declare module "@mui/material/styles" {
  interface Theme {
    inlands: {
      tokens: ColorThemeTokens;
      surface: SurfaceMaterialId;
      geometry: GeometryStyleId;
      largeType: boolean;
      isGlass: boolean;
      hasCustomBg: boolean;
    };
  }
  interface ThemeOptions {
    inlands?: {
      tokens: ColorThemeTokens;
      surface: SurfaceMaterialId;
      geometry: GeometryStyleId;
      largeType: boolean;
      isGlass: boolean;
      hasCustomBg: boolean;
    };
  }
}

function escapeCssUrl(src: string): string {
  return src.replace(/["\\]/g, (c) => `\\${c}`).replace(/[\r\n]/g, "");
}

function buildSurfaceBackgroundImage(tokens: ColorThemeTokens, surface: SurfaceMaterialId): string {
  if (tokens.id === "high-contrast") return "none";
  if (surface === "acrylic") {
    return [
      `radial-gradient(60% 55% at 18% 0%, ${alpha(tokens.card2, 0.9)}, transparent 72%)`,
      `radial-gradient(55% 50% at 92% 100%, ${alpha(tokens.blue, 0.24)}, transparent 72%)`,
    ].join(", ");
  }
  if (surface === "specular") {
    return [
      `radial-gradient(44% 48% at 8% 6%, ${alpha(tokens.accent, 0.52)}, transparent 70%)`,
      `radial-gradient(40% 46% at 94% 2%, ${alpha(tokens.blue, 0.48)}, transparent 70%)`,
      `radial-gradient(52% 50% at 84% 98%, ${alpha(tokens.accent, 0.36)}, transparent 72%)`,
      `radial-gradient(66% 54% at 54% 34%, ${alpha(tokens.blue, 0.28)}, transparent 74%)`,
      `radial-gradient(36% 40% at 0% 96%, ${alpha(tokens.blue, 0.32)}, transparent 70%)`,
    ].join(", ");
  }
  if (surface === "neon") {
    return [
      `radial-gradient(48% 42% at 10% 0%, ${alpha(tokens.accent, 0.32)}, transparent 70%)`,
      `radial-gradient(44% 40% at 92% 100%, ${alpha(tokens.blue, 0.32)}, transparent 70%)`,
    ].join(", ");
  }
  if (surface === "glass") {
    return [
      `radial-gradient(42% 46% at 10% 10%, ${alpha(tokens.accent, 0.48)}, transparent 70%)`,
      `radial-gradient(38% 44% at 90% 4%, ${alpha(tokens.blue, 0.44)}, transparent 70%)`,
      `radial-gradient(50% 48% at 80% 96%, ${alpha(tokens.accent, 0.34)}, transparent 72%)`,
      `radial-gradient(34% 38% at 2% 92%, ${alpha(tokens.blue, 0.28)}, transparent 70%)`,
      `radial-gradient(64% 52% at 52% 36%, ${alpha(tokens.blue, 0.24)}, transparent 74%)`,
    ].join(", ");
  }
  return "none";
}

function getSurfaceMetrics(
  tokens: ColorThemeTokens,
  surface: SurfaceMaterialId,
  geometry: GeometryStyleId,
) {
  const isDark = tokens.mode === "dark";
  const isHighContrast = tokens.id === "high-contrast";
  const isCalm = geometry === "calm";
  const isFlat = geometry === "flat";

  switch (surface) {
    case "glass":
      return {
        surfaceBg: alpha(tokens.card, isHighContrast ? 0.9 : isCalm ? 0.56 : 0.48),
        surfaceLine: alpha(tokens.line, isCalm ? 0.45 : 0.58),
        surfaceShadow: isFlat
          ? `inset 0 1px 0 ${alpha("#ffffff", isDark ? 0.14 : 0.42)}`
          : `0 10px 34px -12px ${alpha(tokens.ink, isCalm ? 0.18 : 0.28)}, inset 0 1px 0 ${alpha("#ffffff", isDark ? 0.16 : 0.45)}`,
        blur: "blur(24px) saturate(1.9)",
        appBarBg: alpha(tokens.paper, 0.56),
        drawerBg: alpha(tokens.paper, 0.56),
        menuBg: alpha(tokens.card, 0.88),
        borderWidth: 1,
        specularRim: false,
      };
    case "acrylic":
      return {
        surfaceBg: alpha(tokens.card, isHighContrast ? 0.9 : isCalm ? 0.66 : 0.58),
        surfaceLine: alpha(tokens.line, isCalm ? 0.48 : 0.64),
        surfaceShadow: isFlat
          ? `inset 0 1px 0 ${alpha("#ffffff", isDark ? 0.12 : 0.4)}`
          : `0 12px 34px -16px ${alpha(tokens.ink, isCalm ? 0.2 : 0.32)}, inset 0 1px 0 ${alpha("#ffffff", isDark ? 0.14 : 0.46)}`,
        blur: "blur(30px) saturate(1.08)",
        appBarBg: alpha(tokens.paper, 0.62),
        drawerBg: alpha(tokens.paper, 0.62),
        menuBg: alpha(tokens.card, 0.9),
        borderWidth: 1,
        specularRim: false,
      };
    case "specular":
      // 高透光 + 镜面高光边（可自由搭配 flat 4px / calm 16px / liquid 20px / 随主题圆角）
      return {
        surfaceBg: alpha(tokens.card, isHighContrast ? 0.92 : isCalm ? 0.68 : 0.6),
        surfaceLine: isDark
          ? alpha("#ffffff", isCalm ? 0.18 : 0.24)
          : alpha(tokens.lineStrong, isCalm ? 0.62 : 0.78),
        surfaceShadow: isDark
          ? `inset 0 1px 0 ${alpha("#ffffff", 0.26)}, inset 0 -1px 0 ${alpha("#ffffff", 0.06)}`
          : isFlat
            ? `inset 0 1px 0 rgba(255,255,255,0.92), 0 2px 10px -4px ${alpha(tokens.ink, 0.12)}`
            : `0 12px 32px -12px ${alpha(tokens.ink, isCalm ? 0.12 : 0.18)}, inset 0 1px 0 rgba(255,255,255,0.94)`,
        blur: "blur(14px) saturate(1.75)",
        appBarBg: alpha(tokens.paper, 0.58),
        drawerBg: alpha(tokens.paper, 0.58),
        menuBg: alpha(tokens.card, 0.9),
        borderWidth: 1,
        specularRim: true,
      };
    case "brutal":
      return {
        surfaceBg: tokens.card,
        surfaceLine: tokens.ink,
        surfaceShadow: `4px 4px 0 ${tokens.ink}`,
        blur: "none",
        appBarBg: tokens.paper,
        drawerBg: tokens.paper,
        menuBg: tokens.card,
        borderWidth: 2,
        specularRim: false,
      };
    case "neon":
      return {
        surfaceBg: alpha(tokens.card, 0.88),
        surfaceLine: alpha(tokens.accent, 0.55),
        surfaceShadow: `0 0 0 1px ${alpha(tokens.accent, 0.42)}, 0 0 22px -6px ${alpha(tokens.accent, 0.62)}`,
        blur: "blur(10px) saturate(1.4)",
        appBarBg: alpha(tokens.paper, 0.78),
        drawerBg: alpha(tokens.paper, 0.78),
        menuBg: alpha(tokens.card, 0.94),
        borderWidth: 1,
        specularRim: false,
      };
    case "solid":
    default:
      return {
        surfaceBg: isCalm ? alpha(tokens.card, 0.84) : tokens.card,
        surfaceLine: isCalm ? alpha(tokens.line, 0.62) : tokens.line,
        surfaceShadow: "none",
        blur: "none",
        appBarBg: tokens.paper,
        drawerBg: tokens.paper,
        menuBg: tokens.card,
        borderWidth: 1,
        specularRim: false,
      };
  }
}

export function createWorkspaceTheme(
  optionsOrMode: WorkspaceThemeOptions | ThemeMode,
  legacyReducedMotion = false,
): Theme {
  const opts: WorkspaceThemeOptions =
    typeof optionsOrMode === "string"
      ? {
          colorThemeId: optionsOrMode === "dark" ? "github-dark" : "github-light",
          surface: "solid",
          geometry: "theme",
          reducedMotion: legacyReducedMotion,
        }
      : optionsOrMode;

  const tokens =
    COLOR_THEME_MAP[opts.colorThemeId ?? "github-light"] ?? COLOR_THEME_MAP["github-light"];

  const fromSkin = opts.skin ? skinToParts(opts.skin) : null;
  const surface: SurfaceMaterialId = opts.surface ?? fromSkin?.surface ?? "solid";
  const geometry: GeometryStyleId = opts.geometry ?? fromSkin?.geometry ?? "theme";
  const largeType = opts.largeType ?? fromSkin?.largeType ?? false;

  const reducedMotion = Boolean(opts.reducedMotion);
  const bg = opts.customBg ?? DEFAULT_CUSTOM_BG;
  const hasCustomBg = Boolean(bg.src && !opts.previewOnly);
  const glass = isGlassSurface(surface);
  const m = getSurfaceMetrics(tokens, surface, geometry);
  const radii = resolveRadiusForGeometry(tokens, geometry);
  const bgImage = buildSurfaceBackgroundImage(tokens, surface);

  const glassSurfaceCss =
    m.blur !== "none"
      ? {
          backdropFilter: m.blur,
          WebkitBackdropFilter: m.blur,
        }
      : {};

  const bodyTextExtra: Record<string, string> = {};
  if (hasCustomBg && bg.text === "bold") {
    bodyTextExtra.WebkitTextStroke = "0.55px currentColor";
  } else if (hasCustomBg && bg.text === "glow") {
    bodyTextExtra.textShadow = `0 0 3px ${tokens.paper}, 0 0 10px ${tokens.paper}, 0 0 22px ${alpha(tokens.paper, 0.72)}`;
  }

  return createTheme({
    inlands: {
      tokens,
      surface,
      geometry,
      largeType,
      isGlass: glass,
      hasCustomBg,
    },
    palette: {
      mode: tokens.mode,
      primary: {
        main: tokens.accent,
        contrastText: tokens.accentInk,
      },
      secondary: {
        main: tokens.blue,
      },
      success: {
        main: tokens.ok,
      },
      error: {
        main: tokens.bad,
      },
      warning: {
        main: tokens.warn,
      },
      background: {
        default: tokens.paper,
        paper: tokens.card,
      },
      text: {
        primary: tokens.ink,
        secondary: glass ? alpha(tokens.ink, 0.76) : tokens.soft,
        disabled: tokens.faint,
      },
      divider: m.surfaceLine,
      action: {
        hover: alpha(tokens.accent, tokens.mode === "dark" ? 0.14 : 0.08),
        selected: tokens.accentWeak,
      },
    },
    shape: {
      borderRadius: radii.cardRadius,
    },
    typography: {
      ...(geometry === "calm"
        ? {
            body1: { lineHeight: 1.85, letterSpacing: "0.01em" },
            body2: { lineHeight: 1.75, letterSpacing: "0.01em" },
          }
        : {}),
      ...(largeType
        ? {
            h4: {
              fontSize: "clamp(2rem, 4.2vw, 3rem)",
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
              fontWeight: 800,
            },
            h5: {
              fontSize: "clamp(1.6rem, 3vw, 2.2rem)",
              lineHeight: 1.12,
              letterSpacing: "-0.015em",
              fontWeight: 800,
            },
            h6: {
              fontSize: "1.35rem",
              letterSpacing: "-0.01em",
              fontWeight: 700,
            },
          }
        : {}),
      ...(surface === "neon"
        ? {
            h4: {
              textShadow: `0 0 22px ${alpha(tokens.accent, 0.6)}`,
            },
            h5: {
              textShadow: `0 0 18px ${alpha(tokens.accent, 0.55)}`,
            },
          }
        : {}),
    },
    transitions: reducedMotion
      ? {
          create: () => "none",
          duration: {
            shortest: 0,
            shorter: 0,
            short: 0,
            standard: 0,
            complex: 0,
            enteringScreen: 0,
            leavingScreen: 0,
          },
        }
      : undefined,
    components: {
      ...(opts.previewOnly
        ? {}
        : {
            MuiCssBaseline: {
              styleOverrides: {
                html: {
                  colorScheme: tokens.mode,
                  backgroundColor: tokens.paper,
                  ...(bgImage !== "none"
                    ? {
                        backgroundImage: bgImage,
                        backgroundAttachment: "fixed",
                        backgroundRepeat: "no-repeat",
                      }
                    : {}),
                  ...(hasCustomBg
                    ? {
                        "&::before": {
                          content: '""',
                          position: "fixed",
                          inset: 0,
                          zIndex: -2,
                          pointerEvents: "none",
                          backgroundImage: `linear-gradient(rgba(0,0,0,${bg.dim}), rgba(0,0,0,${bg.dim})), url("${escapeCssUrl(bg.src)}")`,
                          backgroundSize: "cover, cover",
                          backgroundPosition: `center, center ${bg.posy}`,
                          backgroundRepeat: "no-repeat, no-repeat",
                        },
                      }
                    : {}),
                },
                body: {
                  backgroundColor:
                    glass || surface === "neon" || hasCustomBg ? "transparent" : tokens.paper,
                  color: tokens.ink,
                  ...(geometry === "calm" ? { lineHeight: 1.85 } : {}),
                  ...bodyTextExtra,
                  ...(glass
                    ? {
                        "&::before": {
                          content: '""',
                          position: "fixed",
                          inset: 0,
                          zIndex: -1,
                          pointerEvents: "none",
                          opacity: surface === "acrylic" ? 0.62 : 0.48,
                          backgroundImage: `radial-gradient(${alpha(tokens.ink, 0.09)} 1px, transparent 1.7px)`,
                          backgroundSize: surface === "acrylic" ? "20px 20px" : "26px 26px",
                        },
                      }
                    : {}),
                },
              },
            },
          }),
      MuiAppBar: {
        styleOverrides: {
          root: {
            backgroundColor: hasCustomBg ? alpha(tokens.paper, 0.65) : m.appBarBg,
            color: tokens.ink,
            ...glassSurfaceCss,
            ...(hasCustomBg && m.blur === "none"
              ? { backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }
              : {}),
            ...(surface === "brutal" ? { borderBottom: `3px solid ${tokens.ink}` } : {}),
            ...(tokens.hasTransFlagBar
              ? {
                  backgroundImage: TRANS_FLAG_GRADIENT,
                  backgroundSize: "100% 4px",
                  backgroundPosition: "bottom left",
                  backgroundRepeat: "no-repeat",
                }
              : {}),
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: hasCustomBg
              ? alpha(tokens.paper, glass ? 0.56 : 0.78)
              : glass
                ? m.surfaceBg
                : m.drawerBg,
            color: tokens.ink,
            borderRight:
              surface === "brutal"
                ? `2px solid ${tokens.ink}`
                : surface === "neon"
                  ? `1px solid ${alpha(tokens.accent, 0.45)}`
                  : m.specularRim
                    ? `1px solid ${tokens.mode === "dark" ? alpha("#ffffff", 0.16) : alpha(tokens.lineStrong, 0.65)}`
                    : "none",
            boxShadow:
              surface === "neon"
                ? `2px 0 20px -8px ${alpha(tokens.accent, 0.5)}`
                : m.specularRim
                  ? `inset -1px 0 0 ${tokens.mode === "dark" ? alpha("#ffffff", 0.14) : "rgba(255,255,255,0.75)"}`
                  : "none",
            ...glassSurfaceCss,
            ...(hasCustomBg && m.blur === "none"
              ? { backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }
              : {}),
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: "none",
            backgroundColor: hasCustomBg && !glass ? alpha(tokens.card, 0.88) : m.surfaceBg,
            ...glassSurfaceCss,
          },
          outlined: {
            borderWidth: m.borderWidth,
            borderColor: m.surfaceLine,
            boxShadow: m.surfaceShadow,
          },
          rounded: {
            borderRadius: radii.cardRadius,
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            position: m.specularRim ? "relative" : undefined,
            borderRadius: radii.cardRadius,
            backgroundColor: hasCustomBg && !glass ? alpha(tokens.card, 0.88) : m.surfaceBg,
            boxShadow: m.surfaceShadow,
            ...glassSurfaceCss,
            ...(surface === "brutal"
              ? {
                  border: `2px solid ${tokens.ink}`,
                }
              : {}),
            ...(m.specularRim
              ? {
                  "&::after": {
                    content: '""',
                    position: "absolute",
                    inset: 0,
                    borderRadius: "inherit",
                    padding: "1px",
                    background:
                      tokens.mode === "dark"
                        ? "linear-gradient(160deg, rgba(255,255,255,0.26) 0%, transparent 40%, transparent 62%, rgba(255,255,255,0.08) 100%)"
                        : "linear-gradient(160deg, rgba(255,255,255,0.92) 0%, transparent 40%, transparent 62%, rgba(255,255,255,0.3) 100%)",
                    WebkitMask:
                      "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
                    WebkitMaskComposite: "xor",
                    mask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
                    maskComposite: "exclude",
                    pointerEvents: "none",
                  },
                }
              : {}),
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: radii.cardRadius,
            backgroundColor: m.menuBg,
            border: `${m.borderWidth}px solid ${m.surfaceLine}`,
            boxShadow: surface === "brutal" ? m.surfaceShadow : undefined,
            ...glassSurfaceCss,
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            borderRadius: Math.min(radii.cardRadius, 16),
            backgroundColor: m.menuBg,
            border: `${m.borderWidth}px solid ${m.surfaceLine}`,
            ...(surface === "brutal" ? { boxShadow: m.surfaceShadow } : {}),
            ...glassSurfaceCss,
          },
        },
      },
      MuiPopover: {
        styleOverrides: {
          paper: {
            borderRadius: Math.min(radii.cardRadius, 16),
            backgroundColor: m.menuBg,
            border: `${m.borderWidth}px solid ${m.surfaceLine}`,
            ...(surface === "brutal" ? { boxShadow: m.surfaceShadow } : {}),
            ...glassSurfaceCss,
          },
        },
      },
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
        styleOverrides: {
          root: {
            textTransform: "none",
            borderRadius: radii.buttonRadius,
            ...(surface === "brutal"
              ? {
                  border: `2px solid ${tokens.ink}`,
                  boxShadow: `2px 2px 0 ${tokens.ink}`,
                  "&:hover": {
                    transform: "translate(-1px, -1px)",
                    boxShadow: `3px 3px 0 ${tokens.ink}`,
                  },
                }
              : {}),
            ...(surface === "neon"
              ? {
                  boxShadow: `0 0 18px -4px ${alpha(tokens.accent, 0.65)}`,
                }
              : {}),
          },
          contained: glass
            ? {
                backgroundColor: alpha(tokens.accent, 0.78),
                color: tokens.accentInk,
                border: `1px solid ${alpha(tokens.accent, 0.55)}`,
                boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), 0 6px 18px -10px ${alpha(tokens.accent, 0.72)}`,
                ...glassSurfaceCss,
                "&:hover": {
                  backgroundColor: alpha(tokens.accent, 0.9),
                },
              }
            : undefined,
          outlined: glass
            ? {
                backgroundColor: m.surfaceBg,
                borderColor: m.surfaceLine,
                ...glassSurfaceCss,
              }
            : undefined,
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            borderRadius: radii.chipRadius,
            ...(surface === "brutal"
              ? {
                  border: `2px solid ${tokens.ink}`,
                  boxShadow: `2px 2px 0 ${tokens.ink}`,
                }
              : {}),
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: radii.inputRadius,
            ...(glass
              ? {
                  backgroundColor: alpha(tokens.card, 0.38),
                  ...glassSurfaceCss,
                }
              : {}),
            ...(surface === "brutal"
              ? {
                  "& .MuiOutlinedInput-notchedOutline": {
                    borderWidth: 2,
                    borderColor: tokens.ink,
                  },
                }
              : {}),
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: radii.listRadius,
            transition: reducedMotion
              ? "none"
              : "background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease",
            "&:hover": {
              backgroundColor: glass
                ? alpha(tokens.card, tokens.mode === "dark" ? 0.34 : 0.58)
                : alpha(tokens.accent, tokens.mode === "dark" ? 0.14 : 0.08),
            },
            "&.Mui-selected": {
              backgroundColor: glass
                ? alpha(tokens.accent, tokens.mode === "dark" ? 0.28 : 0.2)
                : tokens.accentWeak,
              color: tokens.mode === "dark" ? tokens.ink : tokens.accent,
              ...(surface === "brutal"
                ? {
                    border: `2px solid ${tokens.ink}`,
                    boxShadow: `2px 2px 0 ${tokens.ink}`,
                  }
                : {}),
              ...(surface === "neon"
                ? {
                    border: `1px solid ${alpha(tokens.accent, 0.55)}`,
                    boxShadow: `0 0 14px -4px ${alpha(tokens.accent, 0.65)}`,
                  }
                : {}),
              ...(m.specularRim
                ? {
                    border: `1px solid ${alpha(tokens.accent, tokens.mode === "dark" ? 0.45 : 0.38)}`,
                    boxShadow: `inset 0 1px 0 ${tokens.mode === "dark" ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.8)"}`,
                    ...glassSurfaceCss,
                  }
                : {}),
              "&:hover": {
                backgroundColor: glass
                  ? alpha(tokens.accent, tokens.mode === "dark" ? 0.36 : 0.28)
                  : alpha(tokens.accent, 0.18),
              },
            },
          },
        },
      },
    },
  });
}
