package community

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/notifications"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

const (
	gatePaperTTLSeconds   = 900 // 15 分钟有效
	gateMaxAttemptsPerHr  = 8
	unknownAnswerSentinel = "__unknown__"
)

type GateThemeSpec struct {
	Key   string   `json:"key"`
	Label string   `json:"label"`
	Hint  string   `json:"hint"`
	Cats  []string `json:"cats"`
}

// GateThemes 与原版 legacy-workers/src/quiz.js 的 GATE_THEMES + GATE_THEME_HINT 完全对齐
var GateThemes = []GateThemeSpec{
	{Key: "med", Label: "医疗向", Hint: "雌激素 · 抗雄 · 检查 · 风险 · 就医", Cats: []string{"med", "aa", "test", "risk", "care", "daily"}},
	{Key: "slang", Label: "圈内黑话", Hint: "黑话 · 名词 · 观念", Cats: []string{"slang", "idea"}},
	{Key: "medguide", Label: "用药指南", Hint: "药名 · 剂量 · 服用与监测", Cats: []string{"med", "aa", "test", "risk"}},
	{Key: "culture", Label: "跨性别文化", Hint: "骄傲旗 · 纪念日 · 术语与梗", Cats: []string{"culture"}},
	{Key: "anime", Label: "二次元", Hint: "跨儿角色 · 作品 · 认同与梗", Cats: []string{"anime"}},
}

var gateThemeByKey = func() map[string]GateThemeSpec {
	m := make(map[string]GateThemeSpec, len(GateThemes))
	for _, t := range GateThemes {
		m[t.Key] = t
	}
	return m
}()

type quizQuestionRow struct {
	QstID       string
	Cat         string
	QType       string
	Prompt      string
	Img         string
	Options     []string
	AnswerRaw   []any
	AnswerIndex int
	Why         string
	SrcName     string
	SrcURL      string
	Score       int
	Weight      int
	GateKind    string
}

func cryptoRandInt(n int) int {
	if n <= 1 {
		return 0
	}
	var buf [8]byte
	_, _ = rand.Read(buf[:])
	return int(binary.BigEndian.Uint64(buf[:]) % uint64(n))
}

func shuffleStrings(in []string) []string {
	out := append([]string(nil), in...)
	for i := len(out) - 1; i > 0; i-- {
		j := cryptoRandInt(i + 1)
		out[i], out[j] = out[j], out[i]
	}
	return out
}

func shuffleQuestions(in []quizQuestionRow) []quizQuestionRow {
	out := append([]quizQuestionRow(nil), in...)
	for i := len(out) - 1; i > 0; i-- {
		j := cryptoRandInt(i + 1)
		out[i], out[j] = out[j], out[i]
	}
	return out
}

func weightedSampleQuestions(pool []quizQuestionRow, n int) []quizQuestionRow {
	if n <= 0 || len(pool) == 0 {
		return nil
	}
	rem := append([]quizQuestionRow(nil), pool...)
	if n > len(rem) {
		n = len(rem)
	}
	out := make([]quizQuestionRow, 0, n)
	for len(out) < n {
		totalW := 0
		for _, q := range rem {
			w := q.Weight
			if w < 1 {
				w = 1
			}
			totalW += w
		}
		r := cryptoRandInt(totalW)
		pickIdx := len(rem) - 1
		for i, q := range rem {
			w := q.Weight
			if w < 1 {
				w = 1
			}
			r -= w
			if r < 0 {
				pickIdx = i
				break
			}
		}
		out = append(out, rem[pickIdx])
		rem = append(rem[:pickIdx], rem[pickIdx+1:]...)
	}
	return out
}

// NormalizeFill 与原版 quizbank.js normalizeFill 对齐：忽略大小写、空白、全角/半角与常见标点
func NormalizeFill(s string) string {
	var b strings.Builder
	for _, r := range s {
		// 全角 ASCII 转半角
		if r >= 0xff01 && r <= 0xff5e {
			r = r - 0xfee0
		}
		if unicode.IsSpace(r) || r == '\u3000' {
			continue
		}
		switch r {
		case '。', '．', '.', ',', '，', '、', ';', '；', ':', '：', '!', '！', '?', '？', '"', '\'', '“', '”', '‘', '’', '(', ')', '（', '）':
			continue
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return b.String()
}

func (q *quizQuestionRow) correctTexts() []string {
	if q.QType == "fill" {
		out := make([]string, 0, len(q.AnswerRaw))
		for _, a := range q.AnswerRaw {
			if s := strings.TrimSpace(fmt.Sprint(a)); s != "" {
				out = append(out, s)
			}
		}
		return out
	}
	opts := q.Options
	if q.QType == "bool" {
		opts = []string{"正确", "错误"}
	}
	idxs := make([]int, 0, len(q.AnswerRaw))
	for _, a := range q.AnswerRaw {
		switch v := a.(type) {
		case float64:
			idxs = append(idxs, int(v))
		case int:
			idxs = append(idxs, v)
		}
	}
	if len(idxs) == 0 && q.AnswerIndex >= 0 && q.AnswerIndex < len(opts) {
		idxs = append(idxs, q.AnswerIndex)
	}
	out := make([]string, 0, len(idxs))
	for _, idx := range idxs {
		if idx >= 0 && idx < len(opts) {
			out = append(out, opts[idx])
		}
	}
	return out
}

func isQuizAnswered(qType string, raw any) bool {
	if raw == nil {
		return false
	}
	if s, ok := raw.(string); ok {
		if s == unknownAnswerSentinel {
			return true
		}
		return strings.TrimSpace(s) != ""
	}
	if arr, ok := raw.([]any); ok {
		return len(arr) > 0
	}
	if arr, ok := raw.([]string); ok {
		return len(arr) > 0
	}
	return false
}

func chosenDisplayText(qType string, raw any) string {
	if s, ok := raw.(string); ok {
		if s == unknownAnswerSentinel {
			return "不知道"
		}
		return strings.TrimSpace(s)
	}
	if arr, ok := raw.([]any); ok {
		parts := make([]string, 0, len(arr))
		for _, it := range arr {
			parts = append(parts, fmt.Sprint(it))
		}
		return strings.Join(parts, "、")
	}
	if arr, ok := raw.([]string); ok {
		return strings.Join(arr, "、")
	}
	return ""
}

func gradeQuizQuestion(q *quizQuestionRow, raw any) (ok bool, unknown bool) {
	if raw == nil {
		return false, false
	}
	if s, isStr := raw.(string); isStr && s == unknownAnswerSentinel {
		return false, true
	}
	correct := q.correctTexts()
	if len(correct) == 0 {
		return false, false
	}
	switch q.QType {
	case "fill":
		s, isStr := raw.(string)
		if !isStr {
			return false, false
		}
		norm := NormalizeFill(s)
		if norm == "" {
			return false, false
		}
		for _, ans := range correct {
			if NormalizeFill(ans) == norm {
				return true, false
			}
		}
		return false, false
	case "multi":
		var chosen []string
		switch v := raw.(type) {
		case []any:
			for _, it := range v {
				chosen = append(chosen, fmt.Sprint(it))
			}
		case []string:
			chosen = v
		case string:
			chosen = []string{v}
		}
		if len(chosen) != len(correct) {
			return false, false
		}
		set := make(map[string]bool, len(chosen))
		for _, c := range chosen {
			set[c] = true
		}
		if len(set) != len(correct) {
			return false, false
		}
		for _, ans := range correct {
			if !set[ans] {
				return false, false
			}
		}
		return true, false
	default:
		s, isStr := raw.(string)
		if !isStr {
			return false, false
		}
		return s == correct[0], false
	}
}

func (h *Handler) readGatePlan(ctx context.Context) (optionalN, requiredN, fixedN, passScore int) {
	optionalN = 10
	requiredN = 0
	passScore = 8
	rows, err := h.Store.DB.QueryContext(ctx, `SELECT k, v FROM site_config WHERE k IN ('gate_optional','gate_required','gate_pass_score')`)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var k, v string
			if err := rows.Scan(&k, &v); err == nil {
				if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil && n >= 0 {
					switch k {
					case "gate_optional":
						optionalN = n
					case "gate_required":
						requiredN = n
					case "gate_pass_score":
						passScore = n
					}
				}
			}
		}
	}
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM quiz_questions WHERE status = 'active' AND gate_kind = 'fixed'`).Scan(&fixedN)
	return optionalN, requiredN, fixedN, passScore
}

func (h *Handler) attemptsInLastHour(ctx context.Context, userID string) int {
	var n int
	_ = h.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM quiz_attempts WHERE user_id = ? AND submitted_at IS NOT NULL AND created_at > ?`,
		userID, time.Now().Unix()-3600,
	).Scan(&n)
	return n
}

func (h *Handler) loadActiveQuestions(ctx context.Context) ([]quizQuestionRow, error) {
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT qst_id, theme, q_type, prompt, img, options_json, answer_json, answer_index, explanation, src_name, src_url, score, weight, gate_kind
		 FROM quiz_questions WHERE status = 'active'`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]quizQuestionRow, 0, 100)
	for rows.Next() {
		var q quizQuestionRow
		var optsJSON, ansJSON string
		if err := rows.Scan(&q.QstID, &q.Cat, &q.QType, &q.Prompt, &q.Img, &optsJSON, &ansJSON, &q.AnswerIndex, &q.Why, &q.SrcName, &q.SrcURL, &q.Score, &q.Weight, &q.GateKind); err == nil {
			_ = json.Unmarshal([]byte(optsJSON), &q.Options)
			_ = json.Unmarshal([]byte(ansJSON), &q.AnswerRaw)
			if q.QType == "" {
				q.QType = "single"
			}
			if q.QType == "bool" {
				q.Options = []string{"正确", "错误"}
			}
			if q.Score < 1 {
				q.Score = 1
			}
			if q.Weight < 1 {
				q.Weight = 1
			}
			if q.GateKind == "" {
				q.GateKind = "optional"
			}
			if q.QType == "fill" && len(q.correctTexts()) == 0 {
				continue
			}
			if q.QType != "fill" && len(q.Options) < 2 {
				continue
			}
			out = append(out, q)
		}
	}
	return out, nil
}

// GET /backend-api/quiz/gate?theme=med,anime (user scope: quiz:read)
// 不传 theme 且不传 draw=1 时，只返回准入状态、方向列表与试卷配置（不消耗抽题次数）；
// 传入 theme 或 draw=1 时，按所选方向加权抽题、打乱选项并生成新试卷 attempt_id。
func (h *Handler) GetGatePaper(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()

	var passed bool
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT gate_passed FROM users WHERE user_id = ?`, userID).Scan(&passed)

	optionalN, requiredN, fixedN, passScore := h.readGatePlan(ctx)
	used := h.attemptsInLastHour(ctx, userID)
	attemptsLeft := gateMaxAttemptsPerHr - used
	if attemptsLeft < 0 {
		attemptsLeft = 0
	}

	planObj := gin.H{
		"optional":   optionalN,
		"required":   requiredN,
		"fixed":      fixedN,
		"total":      optionalN + requiredN + fixedN,
		"pass_score": passScore,
	}

	rawTheme := strings.TrimSpace(c.Query("theme"))
	drawFlag := strings.TrimSpace(c.Query("draw"))
	if rawTheme == "" && drawFlag == "" {
		httpx.NoStore(c)
		c.JSON(http.StatusOK, gin.H{
			"need_theme":    true,
			"gate_passed":   passed,
			"themes":        GateThemes,
			"plan":          planObj,
			"pass_score":    passScore,
			"attempts_left": attemptsLeft,
		})
		return
	}

	if attemptsLeft <= 0 {
		httpx.SendDetailError(c, http.StatusTooManyRequests, "试太多次了，一小时后再来")
		return
	}

	selectedKeys := make([]string, 0)
	seenKey := map[string]bool{}
	themeCats := map[string]bool{}
	for _, part := range strings.Split(rawTheme, ",") {
		k := strings.TrimSpace(part)
		if spec, ok := gateThemeByKey[k]; ok && !seenKey[k] {
			seenKey[k] = true
			selectedKeys = append(selectedKeys, k)
			for _, cat := range spec.Cats {
				themeCats[cat] = true
			}
		}
	}

	all, err := h.loadActiveQuestions(ctx)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	chosen := make([]quizQuestionRow, 0, optionalN+requiredN+fixedN)
	chosenSet := map[string]bool{}
	for _, q := range all {
		if q.GateKind == "fixed" {
			chosen = append(chosen, q)
			chosenSet[q.QstID] = true
		}
	}

	themed := len(themeCats) > 0
	drawPool := func(kind string, need int) int {
		if need <= 0 {
			return 0
		}
		pool := make([]quizQuestionRow, 0)
		prefer := make([]quizQuestionRow, 0)
		for _, q := range all {
			if q.GateKind == kind && !chosenSet[q.QstID] {
				pool = append(pool, q)
				if !themed || themeCats[q.Cat] {
					prefer = append(prefer, q)
				}
			}
		}
		src := prefer
		if themed && len(prefer) < need {
			src = pool
		}
		picked := weightedSampleQuestions(src, need)
		for _, q := range picked {
			chosen = append(chosen, q)
			chosenSet[q.QstID] = true
		}
		return len(picked)
	}

	reqDrawn := drawPool("required", requiredN)
	optDrawn := drawPool("optional", optionalN)
	if len(chosen) == 0 {
		httpx.SendDetailError(c, http.StatusServiceUnavailable, "题库暂无可用题目")
		return
	}

	shuffled := shuffleQuestions(chosen)
	maxScore := 0
	qids := make([]string, 0, len(shuffled))
	questionsOut := make([]gin.H, 0, len(shuffled))
	for _, q := range shuffled {
		maxScore += q.Score
		qids = append(qids, q.QstID)
		opts := q.Options
		if q.QType == "single" || q.QType == "multi" {
			opts = shuffleStrings(q.Options)
		} else if q.QType == "fill" {
			opts = []string{}
		}
		questionsOut = append(questionsOut, gin.H{
			"qst_id":  q.QstID,
			"cat":     q.Cat,
			"type":    q.QType,
			"prompt":  q.Prompt,
			"img":     q.Img,
			"options": opts,
			"score":   q.Score,
			"kind":    q.GateKind,
		})
	}

	effectivePass := passScore
	if effectivePass > maxScore {
		effectivePass = maxScore
	}
	themeJoined := strings.Join(selectedKeys, ",")
	attemptID := id.MustNew(id.Qatt)
	qidsRaw, _ := json.Marshal(qids)
	_, err = h.Store.DB.ExecContext(ctx,
		`INSERT INTO quiz_attempts (attempt_id, user_id, theme, question_ids_json, max_score, pass_score, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		attemptID, userID, themeJoined, string(qidsRaw), maxScore, effectivePass, time.Now().Unix(),
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"need_theme":      false,
		"attempt_id":      attemptID,
		"gate_passed":     passed,
		"theme":           themeJoined,
		"themes_selected": selectedKeys,
		"themes":          GateThemes,
		"plan":            planObj,
		"total":           len(shuffled),
		"pass_score":      effectivePass,
		"max_score":       maxScore,
		"breakdown":       gin.H{"optional": optDrawn, "required": reqDrawn, "fixed": fixedN},
		"attempts_left":   attemptsLeft,
		"questions":       questionsOut,
	})
}

// POST /backend-api/quiz/gate/submissions (user scope: quiz:write)
func (h *Handler) SubmitGate(c *gin.Context) {
	userID := auth.UserID(c)
	var body struct {
		AttemptID string         `json:"attempt_id"`
		Answers   map[string]any `json:"answers"`
	}
	if !httpx.BindJSONStrict(c, &body, true) {
		return
	}
	v := httpx.NewValidator()
	if !id.IsValid(body.AttemptID, id.Qatt) {
		v.Add("attempt_id", "invalid_id", "attempt_id 必须是合法的 qatt_ 标识符")
	}
	if len(body.Answers) == 0 {
		v.Add("answers", "required", "每题都要答完，做不出来可以选「不知道」")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	var qidsJSON string
	var maxScore, passScore int
	var createdAt int64
	var submitted sql.NullInt64
	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT question_ids_json, max_score, pass_score, created_at, submitted_at FROM quiz_attempts WHERE attempt_id = ? AND user_id = ?`,
		body.AttemptID, userID,
	).Scan(&qidsJSON, &maxScore, &passScore, &createdAt, &submitted)
	if err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	if submitted.Valid {
		httpx.SendDetailError(c, http.StatusConflict, "already_exists")
		return
	}
	if time.Now().Unix()-createdAt > gatePaperTTLSeconds {
		httpx.SendDetailError(c, http.StatusBadRequest, "这套题过期了，请重新抽一组")
		return
	}

	var qids []string
	_ = json.Unmarshal([]byte(qidsJSON), &qids)
	if len(qids) == 0 {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}

	// 读取试卷对应题目
	qMap := make(map[string]quizQuestionRow, len(qids))
	for _, qid := range qids {
		var q quizQuestionRow
		var optsJSON, ansJSON string
		err := h.Store.DB.QueryRowContext(ctx,
			`SELECT qst_id, theme, q_type, prompt, img, options_json, answer_json, answer_index, explanation, src_name, src_url, score, weight, gate_kind
			 FROM quiz_questions WHERE qst_id = ?`,
			qid,
		).Scan(&q.QstID, &q.Cat, &q.QType, &q.Prompt, &q.Img, &optsJSON, &ansJSON, &q.AnswerIndex, &q.Why, &q.SrcName, &q.SrcURL, &q.Score, &q.Weight, &q.GateKind)
		if err != nil {
			httpx.SendDetailError(c, http.StatusConflict, "题目已更新，请重新抽一组")
			return
		}
		_ = json.Unmarshal([]byte(optsJSON), &q.Options)
		_ = json.Unmarshal([]byte(ansJSON), &q.AnswerRaw)
		if q.QType == "" {
			q.QType = "single"
		}
		if q.Score < 1 {
			q.Score = 1
		}
		qMap[qid] = q
	}

	// 校验每题都已作答（或明确选了 __unknown__）
	missing := 0
	for _, qid := range qids {
		q := qMap[qid]
		if !isQuizAnswered(q.QType, body.Answers[qid]) {
			missing++
		}
	}
	if missing > 0 {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "answers",
			Location: "body.answers",
			Code:     "incomplete",
			Message:  fmt.Sprintf("还有 %d 题没答，不会可以点「不知道，跳过」", missing),
		}})
		return
	}

	items := make([]gin.H, 0, len(qids))
	// 逐题明细里先只放「答没答对」，正确答案/解析在确认通过后再回填：
	// 否则一小时 8 次 × 10 题就能把整套题库扒光（2026-12-13 安全审计 §8）。
	type gradedQuestion struct {
		index int
		q     quizQuestionRow
		raw   any
	}
	graded := make([]gradedQuestion, 0, len(qids))
	score := 0
	correctCount := 0
	computedMax := 0
	for _, qid := range qids {
		q := qMap[qid]
		computedMax += q.Score
		rawChoice := body.Answers[qid]
		ok, unknown := gradeQuizQuestion(&q, rawChoice)
		if ok {
			score += q.Score
			correctCount++
		}
		items = append(items, gin.H{
			"qst_id":      q.QstID,
			"cat":         q.Cat,
			"type":        q.QType,
			"prompt":      q.Prompt,
			"img":         q.Img,
			"score":       q.Score,
			"kind":        q.GateKind,
			"ok":          ok,
			"unknown":     unknown,
			"chosen_text": chosenDisplayText(q.QType, rawChoice),
		})
		graded = append(graded, gradedQuestion{index: len(items) - 1, q: q, raw: rawChoice})
	}

	if computedMax > 0 {
		maxScore = computedMax
	}
	if passScore > maxScore {
		passScore = maxScore
	}
	passed := score >= passScore

	// 通过后才下发正确答案与解析。
	if passed {
		for _, g := range graded {
			items[g.index]["correct_text"] = strings.Join(g.q.correctTexts(), "、")
			items[g.index]["why"] = g.q.Why
			items[g.index]["src_name"] = g.q.SrcName
			items[g.index]["src_url"] = g.q.SrcURL
		}
	}

	now := time.Now().Unix()
	if passed && h.RBAC != nil {
		tx, err := h.Store.DB.BeginTx(ctx, nil)
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE quiz_attempts SET score = ?, max_score = ?, passed = ?, submitted_at = ? WHERE attempt_id = ?`,
			score, maxScore, passed, now, body.AttemptID,
		); err != nil {
			_ = tx.Rollback()
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		if err := h.RBAC.PromoteGatePassedTx(ctx, tx, userID, userID, "quiz_gate_passed"); err != nil {
			_ = tx.Rollback()
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
		h.RBAC.InvalidateUser(ctx, userID)
		h.Store.Audit(ctx, userID, "gate_pass", body.AttemptID)
	} else {
		_, _ = h.Store.DB.ExecContext(ctx,
			`UPDATE quiz_attempts SET score = ?, max_score = ?, passed = ?, submitted_at = ? WHERE attempt_id = ?`,
			score, maxScore, passed, now, body.AttemptID,
		)
		if passed {
			_, _ = h.Store.DB.ExecContext(ctx, `UPDATE users SET gate_passed = 1, updated_at = ? WHERE user_id = ?`, now, userID)
			h.Store.Audit(ctx, userID, "gate_pass", body.AttemptID)
		}
	}

	var roles []string
	var permissions []string
	if h.RBAC != nil {
		if snap, err := h.RBAC.ResolveUser(ctx, userID); err == nil && snap != nil {
			roles = snap.Roles
			permissions = snap.Permissions
		}
	}

	if passed && h.Notif != nil {
		_, _ = h.Notif.Create(ctx, notifications.CreateInput{
			UserID:     userID,
			Category:   notifications.CategorySystem,
			EventType:  "gate_passed",
			Title:      "欢迎成为群岛正式成员",
			Body:       fmt.Sprintf("你已以 %d / %d 分通过准入答题，已解锁广场发帖、漂流瓶、私信与资料编辑权限。", score, maxScore),
			Link:       "/account",
			TargetType: "quiz_attempt",
			TargetID:   body.AttemptID,
			AllowSelf:  true,
		})
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"attempt_id":  body.AttemptID,
		"passed":      passed,
		"score":       score,
		"max_score":   maxScore,
		"pass_score":  passScore,
		"correct":     correctCount,
		"total":       len(qids),
		"items":       items,
		"roles":       roles,
		"permissions": permissions,
	})
}
