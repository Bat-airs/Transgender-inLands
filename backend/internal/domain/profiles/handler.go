package profiles

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

var (
	Cities = []string{
		"北京", "天津", "河北", "山西", "内蒙古", "辽宁", "吉林", "黑龙江", "上海",
		"江苏", "浙江", "安徽", "福建", "江西", "山东", "河南", "湖北", "湖南",
		"广东", "广西", "海南", "重庆", "四川", "贵州", "云南", "西藏", "陕西",
		"甘肃", "青海", "宁夏", "新疆", "台湾", "香港", "澳门",
	}
	Intents = map[string]string{"chat": "聊天", "meal": "约饭", "love": "恋爱", "help": "互助"}
	Genders = map[string]string{
		"mtf": "MTF", "mtx": "MTX", "ftm": "FTM", "ftx": "FTX",
		"ally_m": "友跨顺男", "ally_f": "友跨顺女",
	}
	Boards = []gin.H{
		{"key": "chat", "name": "日常交流", "max_chars": 800},
		{"key": "med", "name": "医疗互助", "max_chars": 1500},
		{"key": "life", "name": "生活分享", "max_chars": 1000},
		{"key": "sos", "name": "紧急求助", "max_chars": 1500, "alert": true},
	}
	bannedWords     = []string{"药代", "代购", "转账", "手术中介", "包养", "加微信付费"}
	reBirthday      = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	reHrtStart      = regexp.MustCompile(`^\d{4}-\d{2}$`)
	reTwitter       = regexp.MustCompile(`^[A-Za-z0-9_]{1,15}$`)
	reDecorWidgetID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

type ContactItem struct {
	Type  string `json:"type"`
	Value string `json:"value"`
}

const decorMessageMaxRunes = 200

type Handler struct {
	Store *store.Store
}

func hasBannedWord(s string) bool {
	for _, w := range bannedWords {
		if strings.Contains(s, w) {
			return true
		}
	}
	return false
}

func containsStr(list []string, target string) bool {
	for _, s := range list {
		if s == target {
			return true
		}
	}
	return false
}

func pickVis(v, fallback string) string {
	if v == "public" || v == "hidden" {
		return v
	}
	if fallback == "public" || fallback == "hidden" {
		return fallback
	}
	return "public"
}

func parseStringSlice(raw string) []string {
	var out []string
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		return []string{}
	}
	return out
}

func parseContacts(raw string) []ContactItem {
	var out []ContactItem
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		return []ContactItem{}
	}
	return out
}

func nsPtr(ns sql.NullString) *string {
	if !ns.Valid || strings.TrimSpace(ns.String) == "" {
		return nil
	}
	v := ns.String
	return &v
}

// isAllowedAvatarURL 只放行本站上传文件地址（/backend-api/files/<file_id>）或 https 直链，
// 避免 javascript: / data: / http: 等危险或可被中间人替换的头像来源。
func isAllowedAvatarURL(raw string) bool {
	const filesPrefix = "/backend-api/files/"
	if strings.HasPrefix(raw, filesPrefix) {
		return id.IsValid(strings.TrimPrefix(raw, filesPrefix), id.File)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	return u.Scheme == "https" && u.Host != ""
}

// GET /backend-api/site/config
func (h *Handler) SiteConfig(c *gin.Context) {
	ctx := c.Request.Context()
	cfg := map[string]string{
		"notice":            "",
		"registration_open": "1",
		"gate_optional":     "5",
		"gate_pass_score":   "4",
		"group_create_cost": "5",
	}
	rows, err := h.Store.DB.QueryContext(ctx, `SELECT k, v FROM site_config`)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var k, v string
			if err := rows.Scan(&k, &v); err == nil {
				cfg[k] = v
			}
		}
	}
	gateOpt, _ := strconv.Atoi(cfg["gate_optional"])
	if gateOpt <= 0 {
		gateOpt = 5
	}
	gatePass, _ := strconv.Atoi(cfg["gate_pass_score"])
	if gatePass <= 0 {
		gatePass = 4
	}
	groupCost, _ := strconv.Atoi(cfg["group_create_cost"])

	c.JSON(http.StatusOK, gin.H{
		"site_name":         "MTF群岛",
		"notice":            cfg["notice"],
		"registration_open": cfg["registration_open"] == "1",
		"invite_required":   false,
		"gate_total":        gateOpt,
		"gate_pass_score":   gatePass,
		"group_create_cost": groupCost,
		"cities":            Cities,
		"intents":           Intents,
		"genders":           Genders,
		"boards":            Boards,
	})
}

// GET /backend-api/site/home
func (h *Handler) SiteHome(c *gin.Context) {
	var md string
	_ = h.Store.DB.QueryRowContext(c.Request.Context(), `SELECT v FROM site_config WHERE k = 'home_md'`).Scan(&md)
	c.JSON(http.StatusOK, gin.H{"md": md})
}

// GET /backend-api/site/stats
func (h *Handler) SiteStats(c *gin.Context) {
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT city, COUNT(*) FROM users WHERE status = 'active' AND reviewed = 1 AND city <> '' GROUP BY city ORDER BY COUNT(*) DESC`,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	counts := map[string]int{}
	total := 0
	for rows.Next() {
		var city string
		var n int
		if err := rows.Scan(&city, &n); err == nil {
			counts[city] = n
			total += n
		}
	}
	c.JSON(http.StatusOK, gin.H{"cities": counts, "total": total})
}

// GET /backend-api/memorials
func (h *Handler) ListMemorials(c *gin.Context) {
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT memorial_id, name, dates, tribute, created_at FROM memorials ORDER BY created_at DESC LIMIT 100`,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var mid, name, dates, tribute string
		var createdAt int64
		if err := rows.Scan(&mid, &name, &dates, &tribute, &createdAt); err == nil {
			items = append(items, gin.H{
				"memorial_id": mid,
				"name":        name,
				"dates":       dates,
				"tribute":     tribute,
				"created_at":  createdAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// GET /backend-api/profiles?city=&page=1
func (h *Handler) ListProfiles(c *gin.Context) {
	city := strings.TrimSpace(c.Query("city"))
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	const pageSize = 24
	offset := (page - 1) * pageSize
	viewerID := auth.UserID(c)

	args := []any{}
	where := `status = 'active' AND reviewed = 1`
	if city != "" && containsStr(Cities, city) {
		where += ` AND city = ?`
		args = append(args, city)
	}
	if viewerID != "" {
		where += ` AND user_id NOT IN (SELECT target_user_id FROM blocks WHERE blocker_user_id = ?)`
		args = append(args, viewerID)
	}
	args = append(args, pageSize+1, offset)

	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT user_id, name, display_name, avatar, city, region, gender, gender_vis, bio, intent_json, contact_visibility, panic
		 FROM users WHERE `+where+` ORDER BY last_active_at DESC, created_at DESC LIMIT ? OFFSET ?`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	list := make([]gin.H, 0, pageSize)
	for rows.Next() {
		var uid, ucity, uregion, gender, genderVis, bio, intentJSON, contactVis string
		var name, displayName, avatar sql.NullString
		var panicFlag bool
		if err := rows.Scan(&uid, &name, &displayName, &avatar, &ucity, &uregion, &gender, &genderVis, &bio, &intentJSON, &contactVis, &panicFlag); err == nil {
			shownGender := ""
			if genderVis == "public" {
				shownGender = Genders[gender]
			}
			shownBio := ""
			if viewerID != "" {
				shownBio = bio
			}
			title := nsPtr(displayName)
			if title == nil {
				title = nsPtr(name)
			}
			list = append(list, gin.H{
				"user_id":            uid,
				"display_name":       title,
				"avatar":             nsPtr(avatar),
				"city":               ucity,
				"region":             uregion,
				"gender":             shownGender,
				"bio":                shownBio,
				"intent":             parseStringSlice(intentJSON),
				"contact_visibility": contactVis,
				"offline":            panicFlag,
			})
		}
	}
	hasMore := false
	if len(list) > pageSize {
		hasMore = true
		list = list[:pageSize]
	}
	c.JSON(http.StatusOK, gin.H{
		"items":    list,
		"page":     page,
		"has_more": hasMore,
		"cities":   Cities,
		"intents":  Intents,
		"genders":  Genders,
	})
}

// GET /backend-api/profiles/:user_id
func (h *Handler) GetPublicProfile(c *gin.Context) {
	targetID := c.Param("user_id")
	if !id.IsValid(targetID, id.User) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_user_id")
		return
	}
	viewerID := auth.UserID(c)
	isSelf := viewerID != "" && viewerID == targetID

	var status, city, region, gender, genderVis, bio, intentJSON, birthday, birthdayVis, hrtStart, hrtVis, twitter, twitterVis, contactVis, homeMD, homeDecor string
	var name, displayName, avatar sql.NullString
	var reviewed, panicFlag, homeReviewed bool
	var createdAt int64

	err := h.Store.DB.QueryRowContext(c.Request.Context(),
		`SELECT name, display_name, avatar, status, reviewed, panic, city, region, gender, gender_vis,
		        bio, intent_json, birthday, birthday_vis, hrt_start, hrt_vis, twitter, twitter_vis,
		        contact_visibility, home_md, home_reviewed, created_at, home_decor
		 FROM users WHERE user_id = ?`,
		targetID,
	).Scan(&name, &displayName, &avatar, &status, &reviewed, &panicFlag, &city, &region, &gender, &genderVis,
		&bio, &intentJSON, &birthday, &birthdayVis, &hrtStart, &hrtVis, &twitter, &twitterVis,
		&contactVis, &homeMD, &homeReviewed, &createdAt, &homeDecor)
	if err == sql.ErrNoRows {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if !isSelf && (status != "active" || !reviewed) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	resp := gin.H{
		"user_id":            targetID,
		"name":               nsPtr(name),
		"display_name":       nsPtr(displayName),
		"avatar":             nsPtr(avatar),
		"city":               city,
		"region":             region,
		"bio":                bio,
		"intent":             parseStringSlice(intentJSON),
		"contact_visibility": contactVis,
		"offline":            panicFlag,
		"created_at":         createdAt,
		"is_self":            isSelf,
	}
	if isSelf || genderVis == "public" {
		resp["gender"] = gender
		resp["gender_label"] = Genders[gender]
	}
	if isSelf || birthdayVis == "public" {
		resp["birthday"] = birthday
	}
	if isSelf || hrtVis == "public" {
		resp["hrt_start"] = hrtStart
	}
	if isSelf || twitterVis == "public" {
		resp["twitter"] = twitter
	}
	if isSelf || homeReviewed {
		resp["home_md"] = homeMD
		resp["home_decor"] = homeDecor
	}

	c.JSON(http.StatusOK, resp)
}

// GET /backend-api/profiles/me (user scope: profiles:read)
func (h *Handler) GetMe(c *gin.Context) {
	userID := auth.UserID(c)
	var name, displayName, email, avatar sql.NullString
	var status, city, region, district, gender, genderVis, bio, intentJSON, birthday, birthdayVis, hrtStart, hrtVis, twitter, twitterVis, contactsJSON, contactVis, albumVis, homeMD, homeDecor string
	var profileVersion, coinBalance int
	var reviewed, panicFlag, gatePassed, homeReviewed bool
	var consentAt sql.NullInt64
	var createdAt int64

	err := h.Store.DB.QueryRowContext(c.Request.Context(),
		`SELECT name, display_name, email, avatar, profile_version, status, reviewed, panic, gate_passed, consent_at,
		        city, region, district, gender, gender_vis, bio, intent_json, birthday, birthday_vis,
		        hrt_start, hrt_vis, twitter, twitter_vis, contacts_json, contact_visibility, album_vis,
		        home_md, home_reviewed, coin_balance, created_at, home_decor
		 FROM users WHERE user_id = ?`,
		userID,
	).Scan(&name, &displayName, &email, &avatar, &profileVersion, &status, &reviewed, &panicFlag, &gatePassed, &consentAt,
		&city, &region, &district, &gender, &genderVis, &bio, &intentJSON, &birthday, &birthdayVis,
		&hrtStart, &hrtVis, &twitter, &twitterVis, &contactsJSON, &contactVis, &albumVis,
		&homeMD, &homeReviewed, &coinBalance, &createdAt, &homeDecor)
	if err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{
		"user_id": userID,
		"idp_profile": gin.H{
			"name":            nsPtr(name),
			"displayName":     nsPtr(displayName),
			"email":           nsPtr(email),
			"avatar":          nsPtr(avatar),
			"profile_version": profileVersion,
		},
		"status":             status,
		"reviewed":           reviewed,
		"panic":              panicFlag,
		"gate_passed":        gatePassed,
		"consented":          consentAt.Valid,
		"city":               city,
		"region":             region,
		"district":           district,
		"gender":             gender,
		"gender_vis":         genderVis,
		"bio":                bio,
		"intent":             parseStringSlice(intentJSON),
		"birthday":           birthday,
		"birthday_vis":       birthdayVis,
		"hrt_start":          hrtStart,
		"hrt_vis":            hrtVis,
		"twitter":            twitter,
		"twitter_vis":        twitterVis,
		"contacts":           parseContacts(contactsJSON),
		"contact_visibility": contactVis,
		"album_vis":          albumVis,
		"home_md":            homeMD,
		"home_decor":         homeDecor,
		"home_reviewed":      homeReviewed,
		"coin_balance":       coinBalance,
		"created_at":         createdAt,
	})
}

type patchMeReq struct {
	Avatar            *string       `json:"avatar"`
	City              *string       `json:"city"`
	Region            *string       `json:"region"`
	District          *string       `json:"district"`
	Gender            *string       `json:"gender"`
	GenderVis         *string       `json:"gender_vis"`
	Bio               *string       `json:"bio"`
	Intent            []string      `json:"intent"`
	Birthday          *string       `json:"birthday"`
	BirthdayVis       *string       `json:"birthday_vis"`
	HrtStart          *string       `json:"hrt_start"`
	HrtVis            *string       `json:"hrt_vis"`
	Twitter           *string       `json:"twitter"`
	TwitterVis        *string       `json:"twitter_vis"`
	Contacts          []ContactItem `json:"contacts"`
	ContactVisibility *string       `json:"contact_visibility"`
	AlbumVis          *string       `json:"album_vis"`
}

func isValidVis(v string) bool {
	return v == "public" || v == "hidden"
}

func validBirthday(s string) (bool, string) {
	if !reBirthday.MatchString(s) {
		return false, "出生日期格式应为 YYYY-MM-DD（例如 2000-12-01）"
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return false, "出生日期不是合法的公历日期"
	}
	if t.Year() < 1920 || t.After(time.Now().UTC()) {
		return false, "出生日期不能晚于今天或早于 1920 年"
	}
	return true, ""
}

func validHrtStart(s string) (bool, string) {
	if !reHrtStart.MatchString(s) {
		return false, "HRT 开始时间格式应为 YYYY-MM（例如 2024-06）"
	}
	t, err := time.Parse("2006-01", s)
	if err != nil {
		return false, "HRT 开始月份无效（月份应为 01–12）"
	}
	if t.Year() < 1970 || t.After(time.Now().UTC()) {
		return false, "HRT 开始时间不能晚于当前月份"
	}
	return true, ""
}

// ValidatePatchMe 针对 PATCH /backend-api/profiles/me 执行全字段校验并返回字段级错误列表。
func ValidatePatchMe(req *patchMeReq) []httpx.FieldError {
	v := httpx.NewValidator()

	if req.City != nil {
		c := strings.TrimSpace(*req.City)
		if c != "" && !containsStr(Cities, c) {
			v.Add("city", "invalid_enum", "省/直辖市不在支持的地区列表中")
		}
	}
	if req.Region != nil {
		r := strings.TrimSpace(*req.Region)
		if len([]rune(r)) > 24 {
			v.Add("region", "too_long", "所在市最多 24 个字符")
		} else if hasBannedWord(r) {
			v.Add("region", "banned_content", "所在市包含站规禁止词")
		}
	}
	if req.District != nil {
		d := strings.TrimSpace(*req.District)
		if len([]rune(d)) > 24 {
			v.Add("district", "too_long", "区县最多 24 个字符")
		} else if hasBannedWord(d) {
			v.Add("district", "banned_content", "区县包含站规禁止词")
		}
	}
	if req.Gender != nil {
		g := strings.TrimSpace(*req.Gender)
		if g != "" {
			if _, ok := Genders[g]; !ok {
				v.Add("gender", "invalid_enum", "性别认同不在允许的枚举值中")
			}
		}
	}
	if req.GenderVis != nil && !isValidVis(strings.TrimSpace(*req.GenderVis)) {
		v.Add("gender_vis", "invalid_enum", "性别可见性只能为 public 或 hidden")
	}
	if req.Bio != nil {
		b := strings.TrimSpace(*req.Bio)
		if len([]rune(b)) > 300 {
			v.Add("bio", "too_long", "个人简介最多 300 字")
		} else if hasBannedWord(b) {
			v.Add("bio", "banned_content", "个人简介包含站规禁止的内容")
		}
	}
	if req.Birthday != nil {
		bday := strings.TrimSpace(*req.Birthday)
		if bday != "" {
			if ok, msg := validBirthday(bday); !ok {
				v.Add("birthday", "invalid_format", msg)
			}
		}
	}
	if req.BirthdayVis != nil && !isValidVis(strings.TrimSpace(*req.BirthdayVis)) {
		v.Add("birthday_vis", "invalid_enum", "生日可见性只能为 public 或 hidden")
	}
	if req.HrtStart != nil {
		hrt := strings.TrimSpace(*req.HrtStart)
		if hrt != "" {
			if ok, msg := validHrtStart(hrt); !ok {
				v.Add("hrt_start", "invalid_format", msg)
			}
		}
	}
	if req.HrtVis != nil && !isValidVis(strings.TrimSpace(*req.HrtVis)) {
		v.Add("hrt_vis", "invalid_enum", "HRT 可见性只能为 public 或 hidden")
	}
	if req.Twitter != nil {
		tw := strings.TrimLeft(strings.TrimSpace(*req.Twitter), "@")
		if tw != "" {
			if !reTwitter.MatchString(tw) {
				v.Add("twitter", "invalid_format", "推特用户名应为 1–15 位字母、数字或下划线（不含 @）")
			} else if hasBannedWord(tw) {
				v.Add("twitter", "banned_content", "推特用户名包含站规禁止词")
			}
		}
	}
	if req.TwitterVis != nil && !isValidVis(strings.TrimSpace(*req.TwitterVis)) {
		v.Add("twitter_vis", "invalid_enum", "推特可见性只能为 public 或 hidden")
	}
	if req.AlbumVis != nil && !isValidVis(strings.TrimSpace(*req.AlbumVis)) {
		v.Add("album_vis", "invalid_enum", "相册可见性只能为 public 或 hidden")
	}
	if req.Avatar != nil {
		a := strings.TrimSpace(*req.Avatar)
		if len(a) > 2048 {
			v.Add("avatar", "too_long", "头像地址过长（最多 2048 字符）")
		} else if a != "" && !isAllowedAvatarURL(a) {
			v.Add("avatar", "invalid_url", "头像需为本站上传的图片地址或 https 直链")
		}
	}
	if req.ContactVisibility != nil {
		cv := strings.TrimSpace(*req.ContactVisibility)
		if cv != "public" && cv != "request" {
			v.Add("contact_visibility", "invalid_enum", "联系方式策略只能为 request 或 public")
		}
	}
	if req.Intent != nil {
		for idx, k := range req.Intent {
			if _, ok := Intents[k]; !ok {
				v.Add(fmt.Sprintf("intent[%d]", idx), "invalid_enum", fmt.Sprintf("不支持的交友意向值 %q", k))
			}
		}
	}
	if req.Contacts != nil {
		if len(req.Contacts) > 10 {
			v.Add("contacts", "too_many", "联系方式最多填写 10 条")
		}
		for idx, item := range req.Contacts {
			t := strings.TrimSpace(item.Type)
			val := strings.TrimSpace(item.Value)
			if t == "" {
				v.Add(fmt.Sprintf("contacts[%d].type", idx), "required", "联系方式类型不能为空")
			} else if len([]rune(t)) > 16 {
				v.Add(fmt.Sprintf("contacts[%d].type", idx), "too_long", "联系方式类型最多 16 字")
			} else if hasBannedWord(t) {
				v.Add(fmt.Sprintf("contacts[%d].type", idx), "banned_content", "联系方式类型包含站规禁止词")
			}
			if val == "" {
				v.Add(fmt.Sprintf("contacts[%d].value", idx), "required", "联系方式内容不能为空")
			} else if len([]rune(val)) > 64 {
				v.Add(fmt.Sprintf("contacts[%d].value", idx), "too_long", "联系方式内容最多 64 字")
			} else if hasBannedWord(val) {
				v.Add(fmt.Sprintf("contacts[%d].value", idx), "banned_content", "联系方式内容包含站规禁止词")
			}
		}
	}

	return v.Errors()
}

// PATCH /backend-api/profiles/me (user scope: profiles:write)
// 修改岛内扩展资料与本站头像。
// 仅接受 /backend-api/files/<file_id> 上传结果或 https 图片直链。
func (h *Handler) PatchMe(c *gin.Context) {
	userID := auth.UserID(c)
	var req patchMeReq
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	if errs := ValidatePatchMe(&req); len(errs) > 0 {
		httpx.SendValidationErrors(c, errs)
		return
	}

	ctx := c.Request.Context()
	var curCity, curRegion, curDistrict, curGender, curGenderVis, curBio, curIntent, curBday, curBdayVis, curHrt, curHrtVis, curTw, curTwVis, curContacts, curContactVis, curAlbumVis string
	var curAvatar sql.NullString
	var gatePassed, reviewed bool
	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT city, region, district, gender, gender_vis, bio, intent_json, birthday, birthday_vis,
		        hrt_start, hrt_vis, twitter, twitter_vis, contacts_json, contact_visibility, album_vis, avatar,
		        gate_passed, reviewed
		 FROM users WHERE user_id = ?`,
		userID,
	).Scan(&curCity, &curRegion, &curDistrict, &curGender, &curGenderVis, &curBio, &curIntent, &curBday, &curBdayVis,
		&curHrt, &curHrtVis, &curTw, &curTwVis, &curContacts, &curContactVis, &curAlbumVis, &curAvatar, &gatePassed, &reviewed)
	if err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	pick := func(p *string, cur string) string {
		if p == nil {
			return cur
		}
		return strings.TrimSpace(*p)
	}

	city := pick(req.City, curCity)
	region := pick(req.Region, curRegion)
	district := pick(req.District, curDistrict)
	gender := pick(req.Gender, curGender)
	bio := pick(req.Bio, curBio)
	bday := pick(req.Birthday, curBday)
	hrt := pick(req.HrtStart, curHrt)
	tw := strings.TrimLeft(pick(req.Twitter, curTw), "@")

	intentJSON := curIntent
	if req.Intent != nil {
		clean := make([]string, 0, len(req.Intent))
		seen := map[string]bool{}
		for _, k := range req.Intent {
			if _, ok := Intents[k]; ok && !seen[k] {
				seen[k] = true
				clean = append(clean, k)
			}
		}
		b, _ := json.Marshal(clean)
		intentJSON = string(b)
	}

	contactsJSON := curContacts
	if req.Contacts != nil {
		clean := make([]ContactItem, 0, len(req.Contacts))
		for _, item := range req.Contacts {
			clean = append(clean, ContactItem{
				Type:  strings.TrimSpace(item.Type),
				Value: strings.TrimSpace(item.Value),
			})
		}
		b, _ := json.Marshal(clean)
		contactsJSON = string(b)
	}

	// 头像：nil = 不改；"" = 清除；其余已通过 ValidatePatchMe 校验。
	avatar := nsPtr(curAvatar)
	if req.Avatar != nil {
		a := strings.TrimSpace(*req.Avatar)
		if a == "" {
			avatar = nil
		} else {
			avatar = &a
		}
	}

	genderVis := pickVis(pick(req.GenderVis, curGenderVis), curGenderVis)
	bdayVis := pickVis(pick(req.BirthdayVis, curBdayVis), curBdayVis)
	hrtVis := pickVis(pick(req.HrtVis, curHrtVis), curHrtVis)
	twVis := pickVis(pick(req.TwitterVis, curTwVis), curTwVis)
	albumVis := pickVis(pick(req.AlbumVis, curAlbumVis), curAlbumVis)
	contactVis := curContactVis
	if req.ContactVisibility != nil {
		contactVis = strings.TrimSpace(*req.ContactVisibility)
	}

	nextReviewed := reviewed
	if city != "" || bio != "" {
		nextReviewed = true
	}
	now := time.Now().Unix()
	res, err := h.Store.DB.ExecContext(ctx,
		`UPDATE users SET
			city = ?, region = ?, district = ?, gender = ?, gender_vis = ?, bio = ?,
			intent_json = ?, birthday = ?, birthday_vis = ?, hrt_start = ?, hrt_vis = ?,
			twitter = ?, twitter_vis = ?, contacts_json = ?, contact_visibility = ?,
			album_vis = ?, avatar = ?, profile_version = profile_version + 1, reviewed = ?, status = 'active', consent_at = COALESCE(consent_at, ?), updated_at = ?
		 WHERE user_id = ? AND status IN ('active', 'hidden')`,
		city, region, district, gender, genderVis, bio,
		intentJSON, bday, bdayVis, hrt, hrtVis,
		tw, twVis, contactsJSON, contactVis,
		albumVis, avatar, nextReviewed, now, now, userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.SendAuthorizationFailure(c, "token_revoked")
		return
	}
	h.Store.Audit(ctx, userID, "profile_update", "")
	// 完善资料一次性奖励：简介与地区都填了，+10 鱼板币（幂等，只发一次）。
	if bio != "" && city != "" {
		_, _, _ = h.Store.AwardCoins(ctx, userID, "profile_complete", 10, "once")
	}
	h.GetMe(c)
}

// POST /backend-api/profiles/me/panic (user scope: profiles:write)
func (h *Handler) TogglePanic(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	var panicFlag bool
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT panic FROM users WHERE user_id = ?`, userID).Scan(&panicFlag); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	next := !panicFlag
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE users SET panic = ?, updated_at = ? WHERE user_id = ?`, next, time.Now().Unix(), userID)
	if next {
		_, _ = h.Store.DB.ExecContext(ctx, `UPDATE meet_bottles SET status = 'deleted' WHERE user_id = ? AND status = 'active'`, userID)
		h.Store.Audit(ctx, userID, "panic_on", "")
	} else {
		h.Store.Audit(ctx, userID, "panic_off", "")
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"panic": next})
}

// PUT /backend-api/profiles/me/home (user scope: profiles:write)
func (h *Handler) SaveMyHome(c *gin.Context) {
	userID := auth.UserID(c)
	var body struct {
		MD string `json:"md"`
	}
	if !httpx.BindJSONStrict(c, &body, true) {
		return
	}
	if len(body.MD) > 64*1024 {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "md",
			Location: "body.md",
			Code:     "too_long",
			Message:  "个人主页内容不能超过 64KB",
		}})
		return
	}
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE users SET home_md = ?, home_reviewed = 1, updated_at = ? WHERE user_id = ?`,
		body.MD, time.Now().Unix(), userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	h.Store.Audit(c.Request.Context(), userID, "user_home_save", "")
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"ok": true, "home_md": body.MD, "home_reviewed": true})
}

// PUT /backend-api/profiles/me/decor (user scope: profiles:write)
// 保存个人主页两侧装饰配置（JSON 字符串：{left:[...],right:[...]}）。
func (h *Handler) SaveMyDecor(c *gin.Context) {
	userID := auth.UserID(c)
	var body struct {
		Decor string `json:"decor"`
	}
	if !httpx.BindJSONStrict(c, &body, true) {
		return
	}
	if len(body.Decor) > 64*1024 {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "decor",
			Location: "body.decor",
			Code:     "too_long",
			Message:  "装饰配置不能超过 64KB",
		}})
		return
	}
	if body.Decor != "" && !json.Valid([]byte(body.Decor)) {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "decor",
			Location: "body.decor",
			Code:     "invalid_format",
			Message:  "装饰配置必须是合法 JSON",
		}})
		return
	}
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE users SET home_decor = ?, updated_at = ? WHERE user_id = ?`,
		body.Decor, time.Now().Unix(), userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	h.Store.Audit(c.Request.Context(), userID, "user_home_decor_save", "")
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /backend-api/profiles/:user_id/decor/messages?widget_id=...
func (h *Handler) ListDecorMessages(c *gin.Context) {
	ownerID := c.Param("user_id")
	widgetID := strings.TrimSpace(c.Query("widget_id"))
	if !id.IsValid(ownerID, id.User) || !reDecorWidgetID.MatchString(widgetID) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	viewerID := auth.UserID(c)
	var status string
	var reviewed bool
	if err := h.Store.DB.QueryRowContext(c.Request.Context(),
		`SELECT status, reviewed FROM users WHERE user_id = ?`, ownerID).Scan(&status, &reviewed); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	if viewerID != ownerID && (status != "active" || !reviewed) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT msg_id, author_id, author_name, content, created_at
		 FROM decor_messages WHERE owner_id = ? AND widget_id = ?
		 ORDER BY created_at DESC LIMIT 20`,
		ownerID, widgetID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0, 20)
	for rows.Next() {
		var msgID, authorID, authorName, content string
		var createdAt int64
		if err := rows.Scan(&msgID, &authorID, &authorName, &content, &createdAt); err == nil {
			items = append(items, gin.H{
				"msg_id":      msgID,
				"author_id":   authorID,
				"author_name": authorName,
				"content":     content,
				"created_at":  createdAt,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// POST /backend-api/profiles/:user_id/decor/messages (user scope: social:write)
func (h *Handler) CreateDecorMessage(c *gin.Context) {
	ownerID := c.Param("user_id")
	authorID := auth.UserID(c)
	var body struct {
		WidgetID string `json:"widget_id"`
		Content  string `json:"content"`
	}
	if !httpx.BindJSONStrict(c, &body, true) {
		return
	}
	widgetID := strings.TrimSpace(body.WidgetID)
	content := strings.TrimSpace(body.Content)
	if !id.IsValid(ownerID, id.User) || !reDecorWidgetID.MatchString(widgetID) {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "widget_id",
			Location: "body.widget_id",
			Code:     "invalid_format",
			Message:  "装饰标识无效",
		}})
		return
	}
	if n := len([]rune(content)); n == 0 || n > decorMessageMaxRunes {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "content",
			Location: "body.content",
			Code:     "invalid_length",
			Message:  fmt.Sprintf("留言需在 1–%d 字之间", decorMessageMaxRunes),
		}})
		return
	}
	if hasBannedWord(content) {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "content",
			Location: "body.content",
			Code:     "banned_content",
			Message:  "留言包含站规禁止的内容",
		}})
		return
	}
	ctx := c.Request.Context()
	var status string
	var reviewed bool
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT status, reviewed FROM users WHERE user_id = ?`, ownerID).Scan(&status, &reviewed); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	if authorID != ownerID && (status != "active" || !reviewed) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	now := time.Now().Unix()
	var recent, hourly int
	_ = h.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM decor_messages WHERE owner_id = ? AND author_id = ? AND created_at > ?`,
		ownerID, authorID, now-60).Scan(&recent)
	if recent > 0 {
		c.Header("Retry-After", "60")
		httpx.SendDetailError(c, http.StatusTooManyRequests, "rate_limited")
		return
	}
	_ = h.Store.DB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM decor_messages WHERE author_id = ? AND created_at > ?`,
		authorID, now-3600).Scan(&hourly)
	if hourly >= 20 {
		c.Header("Retry-After", "3600")
		httpx.SendDetailError(c, http.StatusTooManyRequests, "rate_limited")
		return
	}
	authorName := "群岛成员"
	var name, displayName sql.NullString
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT name, display_name FROM users WHERE user_id = ?`, authorID).Scan(&name, &displayName); err == nil {
		if t := nsPtr(displayName); t != nil {
			authorName = *t
		} else if t := nsPtr(name); t != nil {
			authorName = *t
		}
	}
	msgID := id.MustNew(id.Cmt)
	_, err := h.Store.DB.ExecContext(ctx,
		`INSERT INTO decor_messages (msg_id, owner_id, widget_id, author_id, author_name, content, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		msgID, ownerID, widgetID, authorID, authorName, content, now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"ok": true,
		"item": gin.H{
			"msg_id":      msgID,
			"author_id":   authorID,
			"author_name": authorName,
			"content":     content,
			"created_at":  now,
		},
	})
}

// DELETE /backend-api/profiles/me (user scope: profiles:write)
func (h *Handler) DeleteMe(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	now := time.Now().Unix()

	res, err := h.Store.DB.ExecContext(ctx, `UPDATE users SET status = 'deleted', updated_at = ? WHERE user_id = ? AND status IN ('active', 'hidden')`, now, userID)
	if err != nil {
		httpx.SendDetailError(c, 500, "internal_error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.SendAuthorizationFailure(c, "token_revoked")
		return
	}
	rows, _ := h.Store.DB.QueryContext(ctx, `SELECT session_id FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL`, userID)
	if rows != nil {
		for rows.Next() {
			var sid string
			if err := rows.Scan(&sid); err == nil {
				h.Store.MarkSessionRevoked(ctx, sid, 30*24*time.Hour)
			}
		}
		rows.Close()
	}
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?`, now, userID)

	h.Store.Audit(ctx, userID, "account_delete", "")

	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}
