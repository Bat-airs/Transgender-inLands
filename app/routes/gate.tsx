import { useState } from "react";
import {
  Link,
  redirect,
  useLoaderData,
  useSearchParams,
  type LoaderFunctionArgs,
} from "react-router";
import { useSnackbar } from "notistack";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import Grid from "@mui/material/Grid";
import LinearProgress from "@mui/material/LinearProgress";
import MuiLink from "@mui/material/Link";
import Radio from "@mui/material/Radio";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import CancelRoundedIcon from "@mui/icons-material/CancelRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import SwapHorizRoundedIcon from "@mui/icons-material/SwapHorizRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import { getServerSession } from "~/lib/server/auth.server";
import { backendServerGet } from "~/lib/server/inlands-gateway.server";
import { backendRequest } from "~/lib/client/api";
import { useRefreshAppSession } from "~/lib/client/session-context";

interface GateThemeSpec {
  key: string;
  label: string;
  hint: string;
  cats: string[];
}

interface GatePlan {
  optional: number;
  required: number;
  fixed: number;
  total: number;
  pass_score: number;
}

interface QuizQuestion {
  qst_id: string;
  cat: string;
  type: "single" | "multi" | "bool" | "fill";
  prompt: string;
  img?: string;
  options: string[];
  score: number;
  kind: "optional" | "required" | "fixed";
}

interface GateMetaResponse {
  need_theme: boolean;
  gate_passed: boolean;
  themes: GateThemeSpec[];
  plan: GatePlan;
  pass_score: number;
  attempts_left: number;
}

interface GatePaperResponse extends GateMetaResponse {
  attempt_id: string;
  theme: string;
  themes_selected: string[];
  total: number;
  max_score: number;
  breakdown: { optional: number; required: number; fixed: number };
  questions: QuizQuestion[];
}

interface GradedItem {
  qst_id: string;
  cat: string;
  type: string;
  prompt: string;
  img?: string;
  score: number;
  kind: string;
  ok: boolean;
  unknown: boolean;
  chosen_text: string;
  correct_text?: string;
  why?: string;
  src_name?: string;
  src_url: string;
}

interface GateSubmitResult {
  attempt_id: string;
  passed: boolean;
  score: number;
  max_score: number;
  pass_score: number;
  correct: number;
  total: number;
  items: GradedItem[];
}

type AnswerValue = string | string[];

function isQuestionAnswered(q: QuizQuestion, val: AnswerValue | undefined): boolean {
  if (val === "__unknown__") return true;
  if (q.type === "multi") return Array.isArray(val) && val.length > 0;
  return typeof val === "string" && val.trim() !== "";
}

function kindLabel(kind: string): string {
  if (kind === "fixed") return "必定出现 · ";
  if (kind === "required") return "必答 · ";
  return "";
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await getServerSession(request);
  if (!session) return redirect("/login?callbackUrl=/gate");
  const meta = await backendServerGet<GateMetaResponse>(
    "quiz/gate",
    session.accessToken,
  );
  return { meta };
}

export default function GatePage() {
  const { meta } = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const refreshAppSession = useRefreshAppSession();
  const { enqueueSnackbar } = useSnackbar();
  const rawFrom = searchParams.get("from")?.trim() ?? "";
  const returnTo =
    rawFrom.startsWith("/") && !rawFrom.startsWith("//") && rawFrom !== "/gate"
      ? rawFrom
      : "/account";

  const [gatePassed, setGatePassed] = useState(meta.gate_passed);
  const [attemptsLeft, setAttemptsLeft] = useState(meta.attempts_left);
  const [selectedThemes, setSelectedThemes] = useState<string[]>([]);
  const [stage, setStage] = useState<"pick" | "quiz" | "result">("pick");
  const [drawing, setDrawing] = useState(false);

  const [paper, setPaper] = useState<GatePaperResponse | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<GateSubmitResult | null>(null);

  const plan = meta.plan;
  const themeMap = new Map(meta.themes.map((t) => [t.key, t.label]));
  const mixText =
    `自选 ${plan.optional} + 必答 ${plan.required}` +
    (plan.fixed > 0 ? ` + 必定出现 ${plan.fixed}` : "");

  const toggleTheme = (key: string) => {
    setSelectedThemes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const drawPaper = async (themeKeys: string[]) => {
    if (themeKeys.length === 0) return;
    setDrawing(true);
    try {
      const qs = new URLSearchParams({ theme: themeKeys.join(",") }).toString();
      const nextPaper = await backendRequest<GatePaperResponse>(`quiz/gate?${qs}`, {
        method: "GET",
      });
      setPaper(nextPaper);
      setAttemptsLeft(nextPaper.attempts_left);
      setAnswers({});
      setCurrentIdx(0);
      setResult(null);
      setStage("quiz");
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "抽题失败，请稍后重试", {
        variant: "error",
      });
    } finally {
      setDrawing(false);
    }
  };

  const submitAnswers = async (finalAnswers: Record<string, AnswerValue>) => {
    if (!paper) return;
    const missing = paper.questions.filter(
      (q) => !isQuestionAnswered(q, finalAnswers[q.qst_id]),
    ).length;
    if (missing > 0) {
      enqueueSnackbar(`还有 ${missing} 题没答（不会可以点「不知道，跳过」）`, {
        variant: "warning",
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await backendRequest<GateSubmitResult>("quiz/gate/submissions", {
        method: "POST",
        body: {
          attempt_id: paper.attempt_id,
          answers: finalAnswers,
        },
      });
      setResult(res);
      setAttemptsLeft((n) => Math.max(0, n - 1));
      if (res.passed) {
        setGatePassed(true);
        // 立刻刷新客户端 Session 与 RBAC 权限快照，使全站受门禁页面无缝解锁
        void refreshAppSession();
      }
      setStage("result");
      enqueueSnackbar(
        res.passed
          ? `恭喜通过！得分 ${res.score} / ${res.max_score}`
          : `本次 ${res.score} / ${res.max_score} 分，差一点点～`,
        { variant: res.passed ? "success" : "warning" },
      );
    } catch (err) {
      enqueueSnackbar(err instanceof Error ? err.message : "交卷失败", {
        variant: "error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const activeThemeNames = (paper?.themes_selected ?? selectedThemes)
    .map((k) => themeMap.get(k) ?? k)
    .join(" + ");

  // ---------------- Stage 1: 选择考题方向 ----------------
  if (stage === "pick") {
    return (
      <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
        <Box>
          <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
            入站前，先答 {plan.total} 道题
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
            先选想考的方向：可以全选，也可以只挑一两类，或者只选一个。卷子组成：{mixText}
            ；及格 {plan.pass_score} 分。做完一起判，不会的可以点「不知道」。
          </Typography>
        </Box>

        {gatePassed && (
          <Alert
            severity="success"
            action={
              <Button component={Link} to="/account" color="inherit" size="small" variant="outlined">
                去填资料
              </Button>
            }
          >
            你已通过社群准入测试！可以直接去完善资料，也可以在下方选方向再体验一组题。
          </Alert>
        )}

        <Grid container spacing={1.5}>
          {meta.themes.map((t) => {
            const on = selectedThemes.includes(t.key);
            return (
              <Grid key={t.key} size={{ xs: 12, sm: 6 }}>
                <Card
                  variant="outlined"
                  sx={{
                    height: "100%",
                    borderColor: on ? "primary.main" : "divider",
                    borderWidth: on ? 2 : 1,
                    bgcolor: on ? "action.selected" : "background.paper",
                    transition: "border-color 140ms ease, background-color 140ms ease",
                  }}
                >
                  <CardActionArea
                    aria-pressed={on}
                    onClick={() => toggleTheme(t.key)}
                    sx={{ height: "100%", alignItems: "flex-start" }}
                  >
                    <CardContent sx={{ width: "100%" }}>
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: "center", justifyContent: "space-between", mb: 0.5 }}
                      >
                        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                          {t.label}
                        </Typography>
                        {on && <CheckRoundedIcon fontSize="small" color="primary" />}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        {t.hint}
                      </Typography>
                    </CardContent>
                  </CardActionArea>
                </Card>
              </Grid>
            );
          })}
        </Grid>

        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1.5}
          sx={{ alignItems: { xs: "flex-start", sm: "center" }, justifyContent: "space-between" }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Typography variant="body2" color="text.secondary">
              已选 <strong>{selectedThemes.length}</strong> 个方向
            </Typography>
            <Button
              size="small"
              variant="text"
              onClick={() => setSelectedThemes(meta.themes.map((t) => t.key))}
            >
              全选
            </Button>
            <Button
              size="small"
              variant="text"
              onClick={() => setSelectedThemes([])}
              disabled={selectedThemes.length === 0}
            >
              清空
            </Button>
          </Stack>

          <Typography variant="caption" color="text.secondary">
            本小时剩余抽题次数：{attemptsLeft} / 8
          </Typography>
        </Stack>

        <Box>
          <Button
            variant="contained"
            size="large"
            disabled={selectedThemes.length === 0 || drawing || attemptsLeft <= 0}
            startIcon={drawing ? <CircularProgress size={16} color="inherit" /> : undefined}
            onClick={() => void drawPaper(selectedThemes)}
          >
            {drawing ? "正在抽题..." : "开始答题"}
          </Button>
        </Box>

        <Typography variant="caption" color="text.secondary">
          题目主要出自{" "}
          <MuiLink
            href="https://mtf.wiki/zh-cn/docs/"
            target="_blank"
            rel="noopener noreferrer"
          >
            MtF.wiki
          </MuiLink>{" "}
          与公开作品资料；各方向难度一样，只是主题不同。
        </Typography>
      </Stack>
    );
  }

  // ---------------- Stage 2: 逐题作答向导 ----------------
  if (stage === "quiz" && paper) {
    const qs = paper.questions;
    const q = qs[currentIdx];
    const sel = answers[q.qst_id];
    const isLast = currentIdx === qs.length - 1;
    const answered = isQuestionAnswered(q, sel);
    const progressPct = ((currentIdx + 1) / qs.length) * 100;

    const handleNext = () => {
      if (!answered) return;
      if (isLast) {
        void submitAnswers(answers);
      } else {
        setCurrentIdx((i) => i + 1);
      }
    };

    const handleDunno = () => {
      const nextAnswers: Record<string, AnswerValue> = {
        ...answers,
        [q.qst_id]: "__unknown__",
      };
      setAnswers(nextAnswers);
      if (isLast) {
        void submitAnswers(nextAnswers);
      } else {
        setCurrentIdx((i) => i + 1);
      }
    };

    return (
      <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
        <Box>
          <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
            入站前，先答 {paper.total} 道题
          </Typography>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: "center", flexWrap: "wrap", mb: 1 }}
          >
            <Typography variant="body2" color="text.secondary">
              方向：<strong>{activeThemeNames || "全库随机"}</strong>
            </Typography>
            <Button
              size="small"
              variant="outlined"
              startIcon={<SwapHorizRoundedIcon fontSize="small" />}
              disabled={submitting}
              onClick={() => {
                setStage("pick");
                setPaper(null);
              }}
            >
              换方向
            </Button>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
            题目主要出自{" "}
            <MuiLink
              href="https://mtf.wiki/zh-cn/docs/"
              target="_blank"
              rel="noopener noreferrer"
            >
              MtF.wiki
            </MuiLink>{" "}
            与公开作品资料：用药、检查、风险、黑话、二次元角色这些真的会用到的常识（单选、多选、判断、填空都有）。
            及格线 {paper.pass_score} 分（满分 {paper.max_score} 分）。这一组已经抽好了，做完一起判；不会的直接选「不知道」。
          </Typography>
        </Box>

        <Card variant="outlined">
          <LinearProgress variant="determinate" value={progressPct} />
          <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
            <Stack spacing={2.5}>
              {/* 进度行 + 圆点指示器 */}
              <Stack
                direction="row"
                spacing={1.5}
                sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}
              >
                <Typography variant="body2" color="text.secondary">
                  第 <strong>{currentIdx + 1}</strong> / {qs.length} 题
                </Typography>
                <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                  {qs.map((item, i) => {
                    const isCur = i === currentIdx;
                    const isDone = isQuestionAnswered(item, answers[item.qst_id]);
                    return (
                      <Box
                        key={item.qst_id}
                        role="button"
                        tabIndex={0}
                        aria-label={`跳转到第 ${i + 1} 题`}
                        onClick={() => setCurrentIdx(i)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setCurrentIdx(i);
                          }
                        }}
                        sx={{
                          width: isCur ? 22 : 10,
                          height: 10,
                          borderRadius: "9999px",
                          cursor: "pointer",
                          bgcolor: isCur
                            ? "primary.main"
                            : isDone
                              ? "primary.light"
                              : "action.disabledBackground",
                          transition: "width 140ms ease, background-color 140ms ease",
                        }}
                      />
                    );
                  })}
                </Stack>
              </Stack>

              {/* 题干与分值 */}
              <Stack
                direction="row"
                spacing={1.5}
                sx={{ alignItems: "flex-start", justifyContent: "space-between" }}
              >
                <Stack direction="row" spacing={1.25} sx={{ alignItems: "flex-start", flex: 1 }}>
                  <Chip
                    size="small"
                    color="primary"
                    label={currentIdx + 1}
                    sx={{ fontWeight: 700, minWidth: 28, mt: 0.25 }}
                  />
                  <Typography variant="h6" sx={{ fontWeight: 600, lineHeight: 1.5, fontSize: "1.06rem" }}>
                    {q.prompt}
                  </Typography>
                </Stack>
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${kindLabel(q.kind)}${q.score} 分`}
                  sx={{ flexShrink: 0 }}
                />
              </Stack>

              {/* 可选配图 */}
              {q.img && (
                <Box
                  component="img"
                  src={q.img}
                  alt="题目配图"
                  loading="lazy"
                  sx={{
                    maxWidth: "100%",
                    maxHeight: 320,
                    borderRadius: "12px",
                    border: "1px solid",
                    borderColor: "divider",
                    objectFit: "contain",
                    alignSelf: "flex-start",
                  }}
                />
              )}

              {/* 选项区域（按题型渲染） */}
              {q.type === "fill" ? (
                <Stack spacing={1}>
                  <TextField
                    fullWidth
                    autoFocus
                    placeholder="在这里输入答案"
                    value={typeof sel === "string" && sel !== "__unknown__" ? sel : ""}
                    onChange={(e) =>
                      setAnswers((prev) => ({ ...prev, [q.qst_id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleNext();
                      }
                    }}
                    slotProps={{ htmlInput: { maxLength: 120, autoComplete: "off" } }}
                  />
                  <Typography variant="caption" color="text.secondary">
                    填空：判分时忽略空格、全半角和标点
                  </Typography>
                </Stack>
              ) : q.type === "multi" ? (
                <Stack spacing={1}>
                  {q.options.map((opt) => {
                    const checked = Array.isArray(sel) && sel.includes(opt);
                    return (
                      <Card
                        key={opt}
                        variant="outlined"
                        sx={{
                          borderColor: checked ? "primary.main" : "divider",
                          bgcolor: checked ? "action.selected" : "background.paper",
                        }}
                      >
                        <CardActionArea
                          onClick={() => {
                            setAnswers((prev) => {
                              const cur = Array.isArray(prev[q.qst_id])
                                ? (prev[q.qst_id] as string[])
                                : [];
                              const next = cur.includes(opt)
                                ? cur.filter((x) => x !== opt)
                                : [...cur, opt];
                              const copy = { ...prev };
                              if (next.length > 0) copy[q.qst_id] = next;
                              else delete copy[q.qst_id];
                              return copy;
                            });
                          }}
                          sx={{ px: 1.5, py: 1 }}
                        >
                          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                            <Checkbox checked={checked} size="small" tabIndex={-1} disableRipple />
                            <Typography variant="body2" sx={{ lineHeight: 1.55 }}>
                              {opt}
                            </Typography>
                          </Stack>
                        </CardActionArea>
                      </Card>
                    );
                  })}
                  <Typography variant="caption" color="text.secondary">
                    多选：勾选所有正确项，再点{isLast ? "提交" : "下一题"}
                  </Typography>
                </Stack>
              ) : (
                <Stack spacing={1}>
                  {q.options.map((opt) => {
                    const checked = sel === opt;
                    return (
                      <Card
                        key={opt}
                        variant="outlined"
                        sx={{
                          borderColor: checked ? "primary.main" : "divider",
                          bgcolor: checked ? "action.selected" : "background.paper",
                        }}
                      >
                        <CardActionArea
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [q.qst_id]: opt }))
                          }
                          sx={{ px: 1.5, py: 1 }}
                        >
                          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                            <Radio checked={checked} size="small" tabIndex={-1} disableRipple />
                            <Typography variant="body2" sx={{ lineHeight: 1.55 }}>
                              {opt}
                            </Typography>
                          </Stack>
                        </CardActionArea>
                      </Card>
                    );
                  })}
                </Stack>
              )}

              {sel === "__unknown__" && (
                <Typography variant="caption" color="text.secondary">
                  本题当前已标记为「不知道」，你仍可以重新选择答案或直接继续。
                </Typography>
              )}

              <Divider />

              {/* 底部导航按钮 */}
              <Stack
                direction="row"
                spacing={1.25}
                sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}
              >
                <Box>
                  {currentIdx > 0 && (
                    <Button
                      variant="outlined"
                      color="inherit"
                      startIcon={<ArrowBackRoundedIcon fontSize="small" />}
                      disabled={submitting}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    >
                      上一题
                    </Button>
                  )}
                </Box>

                <Stack direction="row" spacing={1.25}>
                  <Button
                    variant="outlined"
                    color="inherit"
                    disabled={submitting}
                    onClick={handleDunno}
                  >
                    不知道，跳过
                  </Button>
                  <Button
                    variant="contained"
                    disabled={!answered || submitting}
                    endIcon={
                      submitting ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : !isLast ? (
                        <ArrowForwardRoundedIcon fontSize="small" />
                      ) : undefined
                    }
                    onClick={handleNext}
                  >
                    {submitting ? "判卷中..." : isLast ? "提交" : "下一题"}
                  </Button>
                </Stack>
              </Stack>
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    );
  }

  // ---------------- Stage 3: 交卷结果与逐题解析 ----------------
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 760, mx: "auto", width: "100%" }}>
      <Box>
        <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
          准入答题结果
        </Typography>
        <Typography variant="body2" color="text.secondary">
          方向：{activeThemeNames || "全库随机"}
        </Typography>
      </Box>

      {result && (
        <>
          <Alert
            severity={result.passed ? "success" : "warning"}
            sx={{ alignItems: "center" }}
            action={
              result.passed ? (
                <Stack direction="row" spacing={1}>
                  {returnTo !== "/account" && (
                    <Button component={Link} to={returnTo} variant="contained" size="small">
                      返回原页面
                    </Button>
                  )}
                  <Button
                    component={Link}
                    to="/account"
                    variant={returnTo === "/account" ? "contained" : "outlined"}
                    size="small"
                  >
                    去填资料
                  </Button>
                </Stack>
              ) : (
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    variant="outlined"
                    color="inherit"
                    onClick={() => setStage("pick")}
                  >
                    换方向
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={drawing || attemptsLeft <= 0}
                    onClick={() => void drawPaper(selectedThemes)}
                  >
                    换一组再试
                  </Button>
                </Stack>
              )
            }
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {result.passed
                ? `通过：${result.score} / ${result.max_score} 分（答对 ${result.correct}/${result.total} 题）`
                : `差一点：${result.score} / ${result.max_score} 分，及格要 ${result.pass_score} 分（答对 ${result.correct}/${result.total} 题）`}
            </Typography>
          </Alert>

          <Stack spacing={1.5}>
            {result.items.map((it, i) => (
              <Card
                key={it.qst_id}
                variant="outlined"
                sx={{
                  borderColor: it.ok ? "success.light" : "error.light",
                }}
              >
                <CardContent>
                  <Stack spacing={1}>
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "flex-start", justifyContent: "space-between" }}
                    >
                      <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start", flex: 1 }}>
                        {it.ok ? (
                          <CheckCircleRoundedIcon
                            fontSize="small"
                            color="success"
                            sx={{ mt: 0.25, flexShrink: 0 }}
                          />
                        ) : (
                          <CancelRoundedIcon
                            fontSize="small"
                            color="error"
                            sx={{ mt: 0.25, flexShrink: 0 }}
                          />
                        )}
                        <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.45 }}>
                          {i + 1}. {it.prompt}
                        </Typography>
                      </Stack>
                      <Chip
                        size="small"
                        color={it.ok ? "success" : "default"}
                        variant="outlined"
                        label={it.ok ? `+${it.score} 分` : "0 分"}
                      />
                    </Stack>

                    <Typography variant="body2" color="text.secondary">
                      你选了：<strong>{it.chosen_text || "未作答"}</strong>
                      {!it.ok && it.correct_text && (
                        <>
                          {"　"}正确答案：
                          <Box component="strong" sx={{ color: "text.primary" }}>
                            {it.correct_text}
                          </Box>
                        </>
                      )}
                      {!it.ok && !it.correct_text && (
                        <>
                          {"　"}正确答案与解析会在通过后一起给出。
                        </>
                      )}
                    </Typography>

                    {it.why && (
                      <Box
                        sx={{
                          p: 1.25,
                          borderRadius: "10px",
                          bgcolor: "action.hover",
                        }}
                      >
                        <Typography variant="body2" sx={{ lineHeight: 1.65 }}>
                          {it.why}
                        </Typography>
                      </Box>
                    )}

                    {it.src_name && (
                      <Typography variant="caption" color="text.secondary">
                        来源：
                        {it.src_url ? (
                          <MuiLink
                            href={it.src_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            underline="hover"
                            sx={{ display: "inline-flex", alignItems: "center", gap: 0.35 }}
                          >
                            {it.src_name}
                            <OpenInNewRoundedIcon sx={{ fontSize: 13 }} />
                          </MuiLink>
                        ) : (
                          it.src_name
                        )}
                      </Typography>
                    )}
                  </Stack>
                </CardContent>
              </Card>
            ))}
          </Stack>

          <Stack direction="row" spacing={1.5}>
            {result.passed ? (
              <Button component={Link} to="/account" variant="contained">
                去填资料
              </Button>
            ) : (
              <Button
                variant="contained"
                disabled={drawing || attemptsLeft <= 0}
                onClick={() => void drawPaper(selectedThemes)}
              >
                换一组再试
              </Button>
            )}
            <Button variant="outlined" onClick={() => setStage("pick")}>
              返回重选方向
            </Button>
          </Stack>
        </>
      )}
    </Stack>
  );
}
