import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  Box,
  Button,
  Divider,
  IconButton,
  Popover,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  alpha,
} from "@mui/material";
import PaletteOutlinedIcon from "@mui/icons-material/PaletteOutlined";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import LayersOutlinedIcon from "@mui/icons-material/LayersOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import LinkRoundedIcon from "@mui/icons-material/LinkRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import {
  AURA_OPTIONS,
  BG_DIM_OPTIONS,
  BG_POS_OPTIONS,
  BG_TEXT_OPTIONS,
  COLOR_THEMES,
  COMBO_PRESETS,
  GEOMETRIES,
  GEOMETRY_MAP,
  STYLE_COMBOS,
  SURFACE_MAP,
  SURFACES,
  isGlassSurface,
  type AuraSpeed,
  type BgPositionY,
  type BgTextStyle,
  type GeometryStyleId,
  type SurfaceMaterialId,
} from "~/lib/theme/presets";
import { useWorkspaceTheme } from "~/lib/theme/theme-context";

type PickerTab = "color" | "style" | "bg";
type ColorFilter = "all" | "light" | "dark";

export function ThemePickerButton() {
  const {
    prefs,
    resolvedTokens,
    bgHint,
    setColorTheme,
    setSurface,
    setGeometry,
    setLargeType,
    setAura,
    applyPreset,
    updateBg,
    clearBg,
    uploadBgFile,
  } = useWorkspaceTheme();

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PickerTab>("color");
  const [colorFilter, setColorFilter] = useState<ColorFilter>("all");
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const glassActive = isGlassSurface(prefs.surface);
  const hasBg = Boolean(prefs.bg.src);
  const currentSurface = SURFACE_MAP[prefs.surface];
  const currentGeometry = GEOMETRY_MAP[prefs.geometry];

  const filteredColors = useMemo(() => {
    if (colorFilter === "all") return COLOR_THEMES;
    return COLOR_THEMES.filter((t) => t.mode === colorFilter);
  }, [colorFilter]);

  const handleApplyUrl = () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("data:image/")) return;
    updateBg({ src: trimmed, name: "网络图片" });
    setUrlInputOpen(false);
    setUrlDraft("");
  };

  return (
    <>
      <Tooltip
        title={`配色与外观：${resolvedTokens.name} · ${currentSurface.name} · ${currentGeometry.name}（Alt+T）`}
      >
        <IconButton
          ref={btnRef}
          aria-label="配色与外观"
          aria-haspopup="dialog"
          aria-expanded={open ? "true" : undefined}
          onClick={() => setOpen((v) => !v)}
        >
          <PaletteOutlinedIcon fontSize="small" />
        </IconButton>
      </Tooltip>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) uploadBgFile(file);
          e.target.value = "";
        }}
      />

      <Popover
        open={open}
        anchorEl={btnRef.current}
        onClose={() => setOpen(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            elevation: 8,
            sx: {
              mt: 1,
              width: { xs: "calc(100vw - 24px)", sm: 384 },
              maxHeight: "min(calc(100vh - 96px), 620px)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            },
          },
        }}
      >
        {/* 固定头部 + 三分页签 */}
        <Box sx={{ px: 2, pt: 1.75, flexShrink: 0 }}>
          <Stack direction="row" sx={{ alignItems: "baseline", justifyContent: "space-between", gap: 1, mb: 0.75 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              配色与外观
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap>
              {resolvedTokens.name} · {currentSurface.name}
            </Typography>
          </Stack>
          <Tabs
            value={tab}
            onChange={(_, v: PickerTab) => setTab(v)}
            variant="fullWidth"
            sx={{
              minHeight: 36,
              "& .MuiTab-root": {
                minHeight: 36,
                py: 0.5,
                fontSize: "0.8rem",
                fontWeight: 600,
              },
            }}
          >
            <Tab
              value="color"
              icon={<PaletteOutlinedIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
              label="配色"
            />
            <Tab
              value="style"
              icon={<LayersOutlinedIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
              label="质感"
            />
            <Tab
              value="bg"
              icon={<ImageOutlinedIcon sx={{ fontSize: 16 }} />}
              iconPosition="start"
              label="背景"
            />
          </Tabs>
        </Box>

        <Divider />

        {/* 中间内容区（极简细滚动条，按页签分流，不再一屏塞满） */}
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            p: 2,
            scrollbarWidth: "thin",
            "&::-webkit-scrollbar": { width: 5 },
            "&::-webkit-scrollbar-thumb": {
              borderRadius: 999,
              bgcolor: (theme) => alpha(theme.palette.text.primary, 0.2),
            },
          }}
        >
          {tab === "color" && (
            <Stack spacing={1.75}>
              {/* 精选成套预设（并排两张干净按钮卡） */}
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 1,
                }}
              >
                {COMBO_PRESETS.map((preset) => {
                  const active =
                    (!preset.theme || prefs.colorTheme === preset.theme) &&
                    prefs.surface === preset.surface &&
                    prefs.geometry === preset.geometry;
                  return (
                    <Button
                      key={preset.id}
                      variant="outlined"
                      color={active ? "primary" : "inherit"}
                      onClick={() => applyPreset(preset)}
                      sx={{
                        p: 0,
                        overflow: "hidden",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "stretch",
                        textAlign: "left",
                        color: "text.primary",
                        borderColor: active ? "primary.main" : "divider",
                        boxShadow: active
                          ? (theme) => `0 0 0 1px ${theme.palette.primary.main}`
                          : undefined,
                      }}
                    >
                      {preset.swatchGradient && (
                        <Box sx={{ height: 4, width: "100%", backgroundImage: preset.swatchGradient }} />
                      )}
                      <Stack
                        direction="row"
                        spacing={0.75}
                        sx={{ px: 1.25, py: 0.9, alignItems: "center", justifyContent: "space-between" }}
                      >
                        <Typography variant="body2" noWrap sx={{ fontWeight: 700, fontSize: "0.82rem" }}>
                          {preset.name}
                        </Typography>
                        {active && <CheckRoundedIcon color="primary" sx={{ fontSize: 15, flexShrink: 0 }} />}
                      </Stack>
                    </Button>
                  );
                })}
              </Box>

              {/* 浅色 / 深色筛选 + 跟随系统 */}
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between" }}>
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={colorFilter}
                  onChange={(_, v: ColorFilter | null) => {
                    if (v) setColorFilter(v);
                  }}
                  sx={{ "& .MuiToggleButton-root": { py: 0.25, px: 1.1, fontSize: "0.74rem" } }}
                >
                  <ToggleButton value="all">全部</ToggleButton>
                  <ToggleButton value="light">浅色</ToggleButton>
                  <ToggleButton value="dark">深色</ToggleButton>
                </ToggleButtonGroup>

                <Button
                  size="small"
                  variant={prefs.colorTheme === "auto" ? "contained" : "outlined"}
                  startIcon={<AutoAwesomeOutlinedIcon sx={{ fontSize: 14 }} />}
                  onClick={() => setColorTheme("auto")}
                  sx={{ py: 0.35, px: 1.1, fontSize: "0.74rem" }}
                >
                  跟随系统
                </Button>
              </Stack>

              {/* 20 套配色网格 */}
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 0.75,
                }}
              >
                {filteredColors.map((t) => {
                  const selected = prefs.colorTheme === t.id;
                  return (
                    <Button
                      key={t.id}
                      size="small"
                      variant="outlined"
                      color={selected ? "primary" : "inherit"}
                      onClick={() => setColorTheme(t.id)}
                      sx={{
                        justifyContent: "flex-start",
                        gap: 1,
                        px: 1.1,
                        py: 0.7,
                        fontSize: "0.78rem",
                        minWidth: 0,
                        color: "text.primary",
                        borderColor: selected ? "primary.main" : "divider",
                        bgcolor: selected ? (theme) => alpha(theme.palette.primary.main, 0.12) : undefined,
                      }}
                    >
                      <Box
                        component="span"
                        sx={{
                          display: "inline-flex",
                          width: 22,
                          height: 14,
                          borderRadius: "4px",
                          overflow: "hidden",
                          border: "1px solid rgba(128,128,128,0.35)",
                          flexShrink: 0,
                        }}
                      >
                        {t.sw.map((hex, i) => (
                          <Box key={i} component="span" sx={{ flex: 1, bgcolor: hex }} />
                        ))}
                      </Box>
                      <Box
                        component="span"
                        sx={{
                          flex: 1,
                          textAlign: "left",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          fontWeight: selected ? 700 : 500,
                        }}
                      >
                        {t.name}
                      </Box>
                      {selected && <CheckRoundedIcon color="primary" sx={{ fontSize: 14, flexShrink: 0 }} />}
                    </Button>
                  );
                })}
              </Box>
            </Stack>
          )}

          {tab === "style" && (
            <Stack spacing={2}>
              {/* 表面材质 */}
              <Box>
                <Stack direction="row" sx={{ justifyContent: "space-between", mb: 0.75 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                    表面材质
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {currentSurface.hint}
                  </Typography>
                </Stack>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    gap: 0.75,
                  }}
                >
                  {SURFACES.map((s) => {
                    const selected = prefs.surface === s.id;
                    return (
                      <Button
                        key={s.id}
                        size="small"
                        variant={selected ? "contained" : "outlined"}
                        onClick={() => setSurface(s.id as SurfaceMaterialId)}
                        sx={{ py: 0.6, px: 0.75, fontSize: "0.78rem", minWidth: 0 }}
                      >
                        {s.name}
                      </Button>
                    );
                  })}
                </Box>
              </Box>

              {/* 圆角与节奏造型 */}
              <Box>
                <Stack direction="row" sx={{ justifyContent: "space-between", mb: 0.75 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                    圆角与节奏造型
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    主题默认 {resolvedTokens.defaultRadius}px
                  </Typography>
                </Stack>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    gap: 0.75,
                  }}
                >
                  {GEOMETRIES.map((g) => {
                    const selected = prefs.geometry === g.id;
                    return (
                      <Button
                        key={g.id}
                        size="small"
                        variant={selected ? "contained" : "outlined"}
                        onClick={() => setGeometry(g.id as GeometryStyleId)}
                        sx={{ py: 0.6, px: 0.75, fontSize: "0.76rem", minWidth: 0 }}
                      >
                        {g.name}
                      </Button>
                    );
                  })}
                  <Button
                    size="small"
                    variant={prefs.largeType ? "contained" : "outlined"}
                    onClick={() => setLargeType(!prefs.largeType)}
                    endIcon={prefs.largeType ? <CheckRoundedIcon sx={{ fontSize: 14 }} /> : undefined}
                    sx={{
                      py: 0.6,
                      px: 0.75,
                      fontSize: "0.76rem",
                      minWidth: 0,
                    }}
                  >
                    大字标题
                  </Button>
                </Box>
              </Box>

              {/* 快捷材质 × 造型搭配（规整 2 列对齐） */}
              <Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75, fontWeight: 600 }}>
                  推荐材质 × 造型搭配
                </Typography>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: 0.75,
                  }}
                >
                  {STYLE_COMBOS.map((combo) => {
                    const active =
                      prefs.surface === combo.surface && prefs.geometry === combo.geometry;
                    return (
                      <Button
                        key={combo.id}
                        size="small"
                        variant={active ? "contained" : "outlined"}
                        onClick={() => applyPreset(combo)}
                        sx={{ py: 0.55, px: 1, fontSize: "0.76rem", minWidth: 0 }}
                      >
                        {combo.name}
                      </Button>
                    );
                  })}
                </Box>
              </Box>

              {/* 晕点速度 */}
              <Box>
                <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: 0.75 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                    背景晕点
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {glassActive ? "玻璃系漂浮光晕速度" : "仅玻璃系材质生效"}
                  </Typography>
                </Stack>
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  fullWidth
                  disabled={!glassActive}
                  value={prefs.aura}
                  onChange={(_, val: AuraSpeed | null) => {
                    if (val) setAura(val);
                  }}
                >
                  {AURA_OPTIONS.map((opt) => (
                    <ToggleButton key={opt.id} value={opt.id} sx={{ py: 0.35, fontSize: "0.75rem" }}>
                      {opt.label}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </Box>
            </Stack>
          )}

          {tab === "bg" && (
            <Stack spacing={1.75}>
              <Stack direction="row" spacing={1}>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ImageOutlinedIcon fontSize="small" />}
                  onClick={() => fileInputRef.current?.click()}
                  sx={{ flex: 1 }}
                >
                  本地图片
                </Button>
                <Button
                  size="small"
                  variant={urlInputOpen ? "contained" : "outlined"}
                  startIcon={<LinkRoundedIcon fontSize="small" />}
                  onClick={() => setUrlInputOpen((v) => !v)}
                  sx={{ flex: 1 }}
                >
                  图片链接
                </Button>
                {hasBg && (
                  <Button
                    size="small"
                    color="error"
                    variant="outlined"
                    startIcon={<DeleteOutlineRoundedIcon fontSize="small" />}
                    onClick={clearBg}
                  >
                    清除
                  </Button>
                )}
              </Stack>

              {urlInputOpen && (
                <Stack direction="row" spacing={0.75}>
                  <TextField
                    size="small"
                    fullWidth
                    placeholder="粘贴 https:// 图片链接"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleApplyUrl();
                    }}
                  />
                  <Button size="small" variant="contained" onClick={handleApplyUrl} sx={{ flexShrink: 0 }}>
                    应用
                  </Button>
                </Stack>
              )}

              {hasBg ? (
                <>
                  <Box
                    sx={{
                      height: 88,
                      borderRadius: 1.5,
                      border: "1px solid",
                      borderColor: "divider",
                      backgroundImage: `linear-gradient(rgba(0,0,0,${prefs.bg.dim}), rgba(0,0,0,${prefs.bg.dim})), url("${prefs.bg.src.replace(/"/g, '\\"')}")`,
                      backgroundSize: "cover",
                      backgroundPosition: `center ${prefs.bg.posy}`,
                    }}
                  />
                  <Stack spacing={1.25}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="caption" color="text.secondary" sx={{ width: 32 }}>
                        暗度
                      </Typography>
                      <ToggleButtonGroup
                        size="small"
                        exclusive
                        fullWidth
                        value={prefs.bg.dim}
                        onChange={(_, val: number | null) => {
                          if (typeof val === "number") updateBg({ dim: val });
                        }}
                      >
                        {BG_DIM_OPTIONS.map((opt) => (
                          <ToggleButton key={opt.value} value={opt.value} sx={{ py: 0.3, fontSize: "0.74rem" }}>
                            {opt.label}
                          </ToggleButton>
                        ))}
                      </ToggleButtonGroup>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="caption" color="text.secondary" sx={{ width: 32 }}>
                        位置
                      </Typography>
                      <ToggleButtonGroup
                        size="small"
                        exclusive
                        fullWidth
                        value={prefs.bg.posy}
                        onChange={(_, val: BgPositionY | null) => {
                          if (val) updateBg({ posy: val });
                        }}
                      >
                        {BG_POS_OPTIONS.map((opt) => (
                          <ToggleButton key={opt.id} value={opt.id} sx={{ py: 0.3, fontSize: "0.74rem" }}>
                            {opt.label}
                          </ToggleButton>
                        ))}
                      </ToggleButtonGroup>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="caption" color="text.secondary" sx={{ width: 32 }}>
                        文字
                      </Typography>
                      <ToggleButtonGroup
                        size="small"
                        exclusive
                        fullWidth
                        value={prefs.bg.text}
                        onChange={(_, val: BgTextStyle | null) => {
                          if (val !== null) updateBg({ text: val });
                        }}
                      >
                        {BG_TEXT_OPTIONS.map((opt) => (
                          <ToggleButton key={opt.id || "off"} value={opt.id} sx={{ py: 0.3, fontSize: "0.74rem" }}>
                            {opt.label}
                          </ToggleButton>
                        ))}
                      </ToggleButtonGroup>
                    </Stack>
                  </Stack>
                </>
              ) : (
                <Box
                  sx={{
                    py: 3.5,
                    px: 2,
                    textAlign: "center",
                    border: "1px dashed",
                    borderColor: "divider",
                    borderRadius: 1.5,
                  }}
                >
                  <Typography variant="body2" color="text.secondary" gutterBottom>
                    尚未设置自定义背景图
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {bgHint}
                  </Typography>
                </Box>
              )}
            </Stack>
          )}
        </Box>

        <Divider />

        {/* 固定底栏：随时直达 /themes 画廊 */}
        <Stack
          direction="row"
          sx={{
            px: 2,
            py: 1,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Typography variant="caption" color="text.secondary">
            {currentGeometry.name} · Alt+T
          </Typography>
          <Button
            component={Link}
            to="/themes"
            size="small"
            endIcon={<OpenInNewRoundedIcon sx={{ fontSize: 14 }} />}
            onClick={() => setOpen(false)}
            sx={{ px: 1 }}
          >
            全部外观画廊
          </Button>
        </Stack>
      </Popover>
    </>
  );
}
