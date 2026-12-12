import { useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Stack,
  ThemeProvider,
  Typography,
  alpha,
} from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import { createWorkspaceTheme } from "~/lib/theme/create-theme";
import {
  COLOR_THEMES,
  COMBO_PRESETS,
  GEOMETRIES,
  SKINS,
  STYLE_COMBOS,
  SURFACES,
  TRANS_FLAG_GRADIENT,
  isGlassSurface,
  type ColorThemeId,
  type ColorThemeTokens,
  type GeometryStyleId,
  type ResolvedColorThemeId,
  type SurfaceMaterialId,
} from "~/lib/theme/presets";
import { useWorkspaceTheme } from "~/lib/theme/theme-context";

type FilterMode = "all" | "light" | "dark" | "auto";

function StylePreviewCard({
  title,
  badge,
  hint,
  colorThemeId,
  surface,
  geometry,
  largeType = false,
  topFlagBar = false,
  selected,
  onSelect,
}: {
  title: string;
  badge?: string;
  hint: string;
  colorThemeId: ResolvedColorThemeId;
  surface: SurfaceMaterialId;
  geometry: GeometryStyleId;
  largeType?: boolean;
  topFlagBar?: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const previewTheme = useMemo(
    () =>
      createWorkspaceTheme({
        colorThemeId,
        surface,
        geometry,
        largeType,
        previewOnly: true,
      }),
    [colorThemeId, surface, geometry, largeType],
  );
  const tokens = previewTheme.inlands.tokens;
  const glass = isGlassSurface(surface);

  return (
    <Button
      variant="outlined"
      color={selected ? "primary" : "inherit"}
      fullWidth
      aria-pressed={selected}
      onClick={onSelect}
      sx={{
        p: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        justifyContent: "flex-start",
        textAlign: "left",
        overflow: "hidden",
        color: "text.primary",
        borderRadius: (theme) => `${theme.shape.borderRadius}px`,
        borderColor: selected ? "primary.main" : "divider",
        boxShadow: selected
          ? (theme) => `0 0 0 2px ${alpha(theme.palette.primary.main, 0.35)}`
          : undefined,
        "&:hover": {
          borderColor: "primary.main",
        },
      }}
    >
      {topFlagBar && (
        <Box sx={{ height: 5, width: "100%", backgroundImage: TRANS_FLAG_GRADIENT }} />
      )}
      <Box sx={{ px: 2, pt: 1.5, pb: 1.25, width: "100%" }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {title}
          </Typography>
          {badge && (
            <Chip size="small" variant="outlined" label={badge} sx={{ height: 20, fontSize: 11 }} />
          )}
          {selected && (
            <Chip
              size="small"
              color="primary"
              icon={<CheckRoundedIcon />}
              label="当前"
              sx={{ ml: "auto", height: 22 }}
            />
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.35 }}>
          {hint}
        </Typography>
      </Box>

      <ThemeProvider theme={previewTheme}>
        <Box
          sx={{
            p: 2,
            width: "100%",
            flex: 1,
            borderTop: 1,
            borderColor: "divider",
            bgcolor: tokens.paper,
            backgroundImage: glass
              ? [
                  `radial-gradient(60% 70% at 16% 22%, ${alpha(tokens.accent, 0.5)}, transparent 70%)`,
                  `radial-gradient(58% 70% at 84% 16%, ${alpha(tokens.blue, 0.45)}, transparent 70%)`,
                  `radial-gradient(62% 72% at 72% 94%, ${alpha(tokens.accent, 0.32)}, transparent 72%)`,
                ].join(", ")
              : surface === "neon"
                ? `radial-gradient(55% 60% at 15% 15%, ${alpha(tokens.accent, 0.35)}, transparent 70%)`
                : "none",
          }}
        >
          <Card variant="outlined">
            <CardContent sx={{ p: 1.75, "&:last-child": { pb: 1.75 } }}>
              <Typography
                variant="h6"
                sx={{
                  fontWeight: 700,
                  mb: 0.5,
                  fontSize: largeType ? "1.35rem" : "1rem",
                }}
              >
                MTF群岛 · 同城名录
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
                卡片圆角、背景模糊、镜面高光边与按钮风格实时预览。
              </Typography>
              <Stack direction="row" spacing={0.75} sx={{ mb: 1.25, flexWrap: "wrap", rowGap: 0.75 }}>
                <Chip size="small" color="primary" label="全部" />
                <Chip size="small" variant="outlined" label="医疗向" />
                <Chip size="small" variant="outlined" label="12" />
              </Stack>
              <Stack direction="row" spacing={1}>
                <Button component="span" size="small" variant="contained" sx={{ pointerEvents: "none" }}>
                  主要按钮
                </Button>
                <Button component="span" size="small" variant="outlined" sx={{ pointerEvents: "none" }}>
                  次要
                </Button>
              </Stack>
            </CardContent>
          </Card>
        </Box>
      </ThemeProvider>
    </Button>
  );
}

function ColorThemePreviewCard({
  prefId,
  title,
  en,
  modeLabel,
  tokens,
  surface,
  geometry,
  largeType,
  selected,
  onSelect,
}: {
  prefId: ColorThemeId;
  title: string;
  en: string;
  modeLabel: string;
  tokens: ColorThemeTokens;
  surface: SurfaceMaterialId;
  geometry: GeometryStyleId;
  largeType: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const previewTheme = useMemo(
    () =>
      createWorkspaceTheme({
        colorThemeId: tokens.id,
        surface,
        geometry,
        largeType,
        previewOnly: true,
      }),
    [tokens.id, surface, geometry, largeType],
  );

  return (
    <Button
      variant="outlined"
      color={selected ? "primary" : "inherit"}
      fullWidth
      aria-label={`使用配色：${title}`}
      aria-pressed={selected}
      data-theme-card={prefId}
      onClick={onSelect}
      sx={{
        p: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        justifyContent: "flex-start",
        textAlign: "left",
        overflow: "hidden",
        color: "text.primary",
        borderRadius: (theme) => `${theme.shape.borderRadius}px`,
        borderColor: selected ? "primary.main" : "divider",
        boxShadow: selected
          ? (theme) => `0 0 0 2px ${alpha(theme.palette.primary.main, 0.35)}`
          : undefined,
        "&:hover": {
          borderColor: "primary.main",
        },
      }}
    >
      {tokens.hasTransFlagBar && (
        <Box sx={{ height: 5, width: "100%", backgroundImage: TRANS_FLAG_GRADIENT }} />
      )}
      <Stack
        direction="row"
        spacing={0.75}
        sx={{ px: 2, pt: 1.5, pb: 1.25, width: "100%", alignItems: "center", flexWrap: "wrap" }}
      >
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {en}
        </Typography>
        <Chip size="small" variant="outlined" label={modeLabel} sx={{ height: 20, fontSize: 11 }} />
        <Chip
          size="small"
          variant="outlined"
          label={`圆角 ${tokens.defaultRadius}px`}
          sx={{ height: 20, fontSize: 11 }}
        />
        {selected && (
          <Chip
            size="small"
            color="primary"
            icon={<CheckRoundedIcon />}
            label="当前"
            sx={{ ml: "auto", height: 22 }}
          />
        )}
      </Stack>

      <ThemeProvider theme={previewTheme}>
        <Box
          sx={{
            p: 2,
            width: "100%",
            flex: 1,
            borderTop: 1,
            borderColor: tokens.line,
            bgcolor: tokens.paper,
            color: tokens.ink,
            backgroundImage: [
              `radial-gradient(70% 90% at 14% 16%, ${alpha(tokens.accent, 0.18)}, transparent 70%)`,
              `radial-gradient(60% 80% at 88% 22%, ${alpha(tokens.blue, 0.16)}, transparent 70%)`,
            ].join(", "),
          }}
        >
          <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
            MTF群岛 · 同城名录
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
            正文灰度、强调色、主题默认圆角与当前材质均由 MUI ThemeProvider 实时渲染。
          </Typography>
          <Stack direction="row" spacing={0.75} sx={{ mb: 1.25, flexWrap: "wrap", rowGap: 0.75 }}>
            <Chip size="small" color="primary" label="全部" />
            <Chip size="small" variant="outlined" label="医疗向" />
            <Chip size="small" variant="outlined" label="文化作品" />
          </Stack>
          <Card variant="outlined">
            <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
              <Stack spacing={1.25}>
                <Stack direction="row" spacing={1}>
                  <Button component="span" size="small" variant="contained" sx={{ pointerEvents: "none" }}>
                    主要按钮
                  </Button>
                  <Button component="span" size="small" variant="outlined" sx={{ pointerEvents: "none" }}>
                    次要
                  </Button>
                </Stack>
                <Box
                  sx={{
                    px: 1.5,
                    py: 0.85,
                    fontSize: "0.85rem",
                    color: "text.secondary",
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: (theme) => `${Math.min(Number(theme.shape.borderRadius), 14)}px`,
                    bgcolor: isGlassSurface(surface) ? alpha(tokens.card, 0.4) : "transparent",
                  }}
                >
                  输入框示例
                </Box>
                <Alert severity="info" sx={{ py: 0.25, fontSize: "0.78rem" }}>
                  联系方式默认只有你批准的人能看见。
                </Alert>
              </Stack>
            </CardContent>
          </Card>
        </Box>
      </ThemeProvider>
    </Button>
  );
}

export default function ThemesGalleryPage() {
  const {
    prefs,
    resolvedTokens,
    setColorTheme,
    setSurface,
    setGeometry,
    setLargeType,
    applySkin,
    applyPreset,
  } = useWorkspaceTheme();
  const [filter, setFilter] = useState<FilterMode>("all");

  const systemPreviewTokens = useMemo(
    () =>
      COLOR_THEMES.find(
        (t) => t.id === (resolvedTokens.mode === "dark" ? "github-dark" : "github-light"),
      ) ?? COLOR_THEMES[1],
    [resolvedTokens.mode],
  );

  const visibleThemes = useMemo(() => {
    const items: Array<{
      prefId: ColorThemeId;
      title: string;
      en: string;
      modeLabel: string;
      mode: "light" | "dark" | "auto";
      tokens: ColorThemeTokens;
    }> = [
      {
        prefId: "auto",
        title: "跟随系统",
        en: "System",
        modeLabel: "跟随系统",
        mode: "auto",
        tokens: systemPreviewTokens,
      },
      ...COLOR_THEMES.map((t) => ({
        prefId: t.id as ColorThemeId,
        title: t.name,
        en: t.en,
        modeLabel: t.mode === "dark" ? "深色" : "浅色",
        mode: t.mode,
        tokens: t,
      })),
    ];

    if (filter === "all") return items;
    return items.filter((item) => item.mode === filter);
  }, [filter, systemPreviewTokens]);

  return (
    <Stack spacing={4}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          配色与外观
        </Typography>
        <Typography variant="body2" color="text.secondary">
          基于 MUI 主题系统构建：20 套自带专属圆角的配色 × 6 种表面材质 × 5 种圆角与节奏造型（Flat / Calm / Liquid 可自由搭配高透镜面或亚克力）。
        </Typography>
      </Box>

      {/* 成套预设（Button 卡片） */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
          成套预设
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          一键同时切换专属配色、高透光镜面质感与液态胶囊圆角。
        </Typography>
        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "1fr",
              md: "repeat(2, minmax(0, 1fr))",
            },
          }}
        >
          {COMBO_PRESETS.map((preset) => {
            const active =
              (!preset.theme || prefs.colorTheme === preset.theme) &&
              prefs.surface === preset.surface &&
              prefs.geometry === preset.geometry;
            return (
              <StylePreviewCard
                key={preset.id}
                title={preset.name}
                hint={preset.hint}
                colorThemeId={preset.theme ?? resolvedTokens.id}
                surface={preset.surface}
                geometry={preset.geometry}
                largeType={Boolean(preset.largeType)}
                topFlagBar={Boolean(preset.swatchGradient)}
                selected={active}
                onSelect={() => applyPreset(preset)}
              />
            );
          })}
        </Box>
      </Box>

      {/* 自由混搭：表面材质 Button 卡片 × 圆角节奏 Button 卡片 */}
      <Stack spacing={2.5}>
        <Box>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
            自由混搭（表面材质 × 圆角节奏）
          </Typography>
          <Typography variant="body2" color="text.secondary">
            把 Flat / Calm / Liquid 造型拆出来，可与高透光镜面、亚克力、毛玻璃或实色纸面任意组合。
          </Typography>
        </Box>

        <Box>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1.25, fontWeight: 600 }}>
            1. 表面材质
          </Typography>
          <Box
            sx={{
              display: "grid",
              gap: 1.5,
              gridTemplateColumns: {
                xs: "repeat(2, minmax(0, 1fr))",
                md: "repeat(3, minmax(0, 1fr))",
              },
            }}
          >
            {SURFACES.map((s) => {
              const selected = prefs.surface === s.id;
              return (
                <Button
                  key={s.id}
                  variant="outlined"
                  color={selected ? "primary" : "inherit"}
                  fullWidth
                  aria-pressed={selected}
                  onClick={() => setSurface(s.id)}
                  sx={{
                    p: 1.75,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "stretch",
                    justifyContent: "flex-start",
                    textAlign: "left",
                    color: "text.primary",
                    borderRadius: (theme) => `${theme.shape.borderRadius}px`,
                    borderColor: selected ? "primary.main" : "divider",
                    boxShadow: selected
                      ? (theme) => `0 0 0 2px ${alpha(theme.palette.primary.main, 0.35)}`
                      : undefined,
                    "&:hover": { borderColor: "primary.main" },
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center", justifyContent: "space-between", mb: 0.5, width: "100%" }}
                  >
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      {s.name}
                    </Typography>
                    {selected ? (
                      <Chip
                        size="small"
                        color="primary"
                        icon={<CheckRoundedIcon />}
                        label="当前"
                        sx={{ height: 20, fontSize: 11 }}
                      />
                    ) : (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={s.isGlassFamily ? "玻璃系" : s.id}
                        sx={{ height: 20, fontSize: 11 }}
                      />
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                    {s.hint}
                  </Typography>
                </Button>
              );
            })}
          </Box>
        </Box>

        <Box>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1.25, fontWeight: 600 }}>
            2. 圆角与节奏造型（当前配色默认圆角：{resolvedTokens.defaultRadius}px）
          </Typography>
          <Box
            sx={{
              display: "grid",
              gap: 1.5,
              gridTemplateColumns: {
                xs: "repeat(2, minmax(0, 1fr))",
                md: "repeat(3, minmax(0, 1fr))",
              },
            }}
          >
            {GEOMETRIES.map((g) => {
              const selected = prefs.geometry === g.id;
              return (
                <Button
                  key={g.id}
                  variant="outlined"
                  color={selected ? "primary" : "inherit"}
                  fullWidth
                  aria-pressed={selected}
                  onClick={() => setGeometry(g.id)}
                  sx={{
                    p: 1.75,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "stretch",
                    justifyContent: "flex-start",
                    textAlign: "left",
                    color: "text.primary",
                    borderRadius: (theme) => `${theme.shape.borderRadius}px`,
                    borderColor: selected ? "primary.main" : "divider",
                    boxShadow: selected
                      ? (theme) => `0 0 0 2px ${alpha(theme.palette.primary.main, 0.35)}`
                      : undefined,
                    "&:hover": { borderColor: "primary.main" },
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center", justifyContent: "space-between", mb: 0.5, width: "100%" }}
                  >
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                      {g.name}
                    </Typography>
                    {selected ? (
                      <Chip
                        size="small"
                        color="primary"
                        icon={<CheckRoundedIcon />}
                        label="当前"
                        sx={{ height: 20, fontSize: 11 }}
                      />
                    ) : (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={g.radiusLabel}
                        sx={{ height: 20, fontSize: 11 }}
                      />
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                    {g.hint}
                  </Typography>
                </Button>
              );
            })}

            {/* 大字标题排布独立开关 Button 卡片 */}
            <Button
              variant="outlined"
              color={prefs.largeType ? "primary" : "inherit"}
              fullWidth
              aria-pressed={prefs.largeType}
              onClick={() => setLargeType(!prefs.largeType)}
              sx={{
                p: 1.75,
                display: "flex",
                flexDirection: "column",
                alignItems: "stretch",
                justifyContent: "flex-start",
                textAlign: "left",
                color: "text.primary",
                borderRadius: (theme) => `${theme.shape.borderRadius}px`,
                borderColor: prefs.largeType ? "primary.main" : "divider",
                boxShadow: prefs.largeType
                  ? (theme) => `0 0 0 2px ${alpha(theme.palette.primary.main, 0.35)}`
                  : undefined,
                "&:hover": { borderColor: "primary.main" },
              }}
            >
              <Stack
                direction="row"
                spacing={1}
                sx={{ alignItems: "center", justifyContent: "space-between", mb: 0.5, width: "100%" }}
              >
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  大字标题排布
                </Typography>
                <Chip
                  size="small"
                  color={prefs.largeType ? "primary" : "default"}
                  variant={prefs.largeType ? "filled" : "outlined"}
                  icon={prefs.largeType ? <CheckRoundedIcon /> : undefined}
                  label={prefs.largeType ? "已开启" : "未开启"}
                  sx={{ height: 20, fontSize: 11 }}
                />
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                超大加粗标题与紧凑字距，可叠加任意材质与造型
              </Typography>
            </Button>
          </Box>
        </Box>
      </Stack>

      {/* 新增：Flat / Calm / Liquid × 高透镜面 / 亚克力 推荐搭配 */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
          材质 × 造型推荐搭配（Flat / Calm / Liquid × 高透镜面 / 亚克力）
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          点击任意卡片立即应用对应的材质与造型组合，保留你当前选中的配色方案。
        </Typography>
        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "1fr",
              sm: "repeat(2, minmax(0, 1fr))",
              lg: "repeat(3, minmax(0, 1fr))",
            },
          }}
        >
          {STYLE_COMBOS.map((combo) => (
            <StylePreviewCard
              key={combo.id}
              title={combo.name}
              badge={combo.tag}
              hint={combo.hint}
              colorThemeId={resolvedTokens.id}
              surface={combo.surface}
              geometry={combo.geometry}
              largeType={Boolean(combo.largeType)}
              selected={prefs.surface === combo.surface && prefs.geometry === combo.geometry}
              onSelect={() => applyPreset(combo)}
            />
          ))}
        </Box>
      </Box>

      {/* 原版 9 种经典快捷外观 */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
          经典快捷外观（9 种）
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          原版全部 9 种快捷质感，点击一键切换对应的材质与造型。
        </Typography>
        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "1fr",
              sm: "repeat(2, minmax(0, 1fr))",
              lg: "repeat(3, minmax(0, 1fr))",
            },
          }}
        >
          {SKINS.map((s) => (
            <StylePreviewCard
              key={s.id}
              title={s.name}
              badge={s.id}
              hint={s.hint}
              colorThemeId={resolvedTokens.id}
              surface={s.surface}
              geometry={s.geometry}
              largeType={Boolean(s.largeType)}
              selected={
                prefs.surface === s.surface &&
                prefs.geometry === s.geometry &&
                prefs.largeType === Boolean(s.largeType)
              }
              onSelect={() => applySkin(s.id)}
            />
          ))}
        </Box>
      </Box>

      {/* 20 套配色 + 跟随系统 */}
      <Box>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1.5}
          sx={{ justifyContent: "space-between", alignItems: { sm: "center" }, mb: 2 }}
        >
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
              配色方案（20 套 + 跟随系统）
            </Typography>
            <Typography variant="body2" color="text.secondary">
              每套配色都定义了专属默认圆角（4px～16px），在「随主题圆角」下会自动随配色切换。
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            {(
              [
                ["all", "全部"],
                ["light", "浅色"],
                ["dark", "深色"],
                ["auto", "跟随系统"],
              ] as const
            ).map(([key, label]) => (
              <Chip
                key={key}
                clickable
                size="small"
                color={filter === key ? "primary" : "default"}
                variant={filter === key ? "filled" : "outlined"}
                label={label}
                onClick={() => setFilter(key)}
              />
            ))}
            <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
              共 {visibleThemes.length} 套
            </Typography>
          </Stack>
        </Stack>

        <Box
          sx={{
            display: "grid",
            gap: 2,
            gridTemplateColumns: {
              xs: "1fr",
              sm: "repeat(2, minmax(0, 1fr))",
              lg: "repeat(3, minmax(0, 1fr))",
            },
          }}
        >
          {visibleThemes.map((item) => (
            <ColorThemePreviewCard
              key={item.prefId}
              prefId={item.prefId}
              title={item.title}
              en={item.en}
              modeLabel={item.modeLabel}
              tokens={item.tokens}
              surface={prefs.surface}
              geometry={prefs.geometry}
              largeType={prefs.largeType}
              selected={prefs.colorTheme === item.prefId}
              onSelect={() => setColorTheme(item.prefId)}
            />
          ))}
        </Box>
      </Box>
    </Stack>
  );
}
