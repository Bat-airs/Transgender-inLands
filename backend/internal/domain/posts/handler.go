package posts

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/luminet2023/transgender-inlands/backend/internal/auth"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/notifications"
	"github.com/luminet2023/transgender-inlands/backend/internal/domain/profiles"
	"github.com/luminet2023/transgender-inlands/backend/internal/httpx"
	"github.com/luminet2023/transgender-inlands/backend/internal/id"
	"github.com/luminet2023/transgender-inlands/backend/internal/ratelimit"
	"github.com/luminet2023/transgender-inlands/backend/internal/store"
)

const maxImageBytes = 5 << 20  // 5MB
const maxAudioBytes = 15 << 20 // 15MB（个人主页装饰音乐播放器）

var allowedImageMimes = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/webp": ".webp",
	"image/gif":  ".gif",
}

var allowedAudioMimes = map[string]string{
	"audio/mpeg":      ".mp3",
	"audio/mp4":       ".m4a",
	"video/mp4":       ".m4a",
	"application/ogg": ".ogg",
	"audio/ogg":       ".ogg",
	"audio/wav":       ".wav",
	"audio/wave":      ".wav",
	"audio/x-wav":     ".wav",
	"audio/webm":      ".webm",
}

var allowedBoards = map[string]bool{
	"chat": true,
	"med":  true,
	"life": true,
	"sos":  true,
}

var allowedReportReasons = map[string]bool{
	"scam":       true,
	"harassment": true,
	"spam":       true,
	"rules":      true,
	"other":      true,
}

type ImageItem struct {
	FileID   string `json:"file_id"`
	URL      string `json:"url"`
	Filename string `json:"filename"`
}

type Handler struct {
	Store     *store.Store
	UploadDir string
	Notif     *notifications.Service
}

func nsPtr(ns sql.NullString) *string {
	if !ns.Valid || strings.TrimSpace(ns.String) == "" {
		return nil
	}
	v := ns.String
	return &v
}

func parseTagsJSON(raw string) []string {
	var out []string
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		return []string{}
	}
	return out
}

func parseImagesJSON(raw string) []ImageItem {
	var out []ImageItem
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		return []ImageItem{}
	}
	return out
}

// ---------------- 图片上传与读取（默认本机目录 UPLOAD_DIR） ----------------

// POST /backend-api/files (user scope: posts:write)
// 支持图片（≤5MB）与个人主页装饰用音频（≤15MB）。
func (h *Handler) UploadFile(c *gin.Context) {
	userID := auth.UserID(c)
	if r := ratelimit.Allow(c.Request.Context(), h.Store.Redis, h.Store.RedisPrefix,
		"upload:"+userID, 200, 24*time.Hour); !r.Allowed {
		httpx.SendRateLimited(c, r.RetryAfter, "今天上传的文件太多了，明天再试。")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxAudioBytes+64*1024)

	fh, err := c.FormFile("file")
	if err != nil {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "file",
			Location: "body.file",
			Code:     "required",
			Message:  "请选择要上传的文件（multipart 字段名 file）",
		}})
		return
	}
	if fh.Size <= 0 {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "file",
			Location: "body.file",
			Code:     "too_large",
			Message:  "文件不能为空",
		}})
		return
	}

	src, err := fh.Open()
	if err != nil {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	defer src.Close()

	data, err := io.ReadAll(io.LimitReader(src, maxAudioBytes+1))
	if err != nil || int64(len(data)) > maxAudioBytes {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "file",
			Location: "body.file",
			Code:     "too_large",
			Message:  "文件超过 15MB 上限",
		}})
		return
	}

	mimeType := http.DetectContentType(data)
	kind := ""
	var ext string
	if e, ok := allowedImageMimes[mimeType]; ok {
		if int64(len(data)) > maxImageBytes {
			httpx.SendValidationErrors(c, []httpx.FieldError{{
				Field:    "file",
				Location: "body.file",
				Code:     "too_large",
				Message:  "单张图片大小需在 1B 到 5MB 之间",
			}})
			return
		}
		kind, ext = "post_image", e
	} else if e, ok := allowedAudioMimes[mimeType]; ok {
		kind, ext = "decor_audio", e
	} else {
		httpx.SendValidationErrors(c, []httpx.FieldError{{
			Field:    "file",
			Location: "body.file",
			Code:     "invalid_type",
			Message:  "仅支持 PNG/JPEG/WebP/GIF 图片，或 MP3/M4A/OGG/WAV 音频",
		}})
		return
	}

	dir := strings.TrimSpace(h.UploadDir)
	if dir == "" {
		dir = "./uploads"
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	fileID := id.MustNew(id.File)
	diskName := fileID + ext
	diskPath := filepath.Join(dir, diskName)
	if err := os.WriteFile(diskPath, data, 0o644); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	cleanFilename := filepath.Base(strings.TrimSpace(fh.Filename))
	if cleanFilename == "" || cleanFilename == "." || cleanFilename == "/" {
		cleanFilename = diskName
	}
	if len([]rune(cleanFilename)) > 120 {
		cleanFilename = string([]rune(cleanFilename)[:120])
	}

	now := time.Now().Unix()
	_, err = h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT INTO media_files (file_id, owner_user_id, kind, filename, mime_type, size_bytes, storage_path, reviewed, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
		fileID, userID, kind, cleanFilename, mimeType, len(data), diskName, now,
	)
	if err != nil {
		_ = os.Remove(diskPath)
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"file_id":    fileID,
		"url":        "/backend-api/files/" + fileID,
		"filename":   cleanFilename,
		"mime_type":  mimeType,
		"kind":       kind,
		"size_bytes": len(data),
	})
}

// GET /backend-api/files/:file_id
func (h *Handler) ServeFile(c *gin.Context) {
	fileID := c.Param("file_id")
	if !id.IsValid(fileID, id.File) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var mimeType, storagePath string
	err := h.Store.DB.QueryRowContext(c.Request.Context(),
		`SELECT mime_type, storage_path FROM media_files WHERE file_id = ?`, fileID,
	).Scan(&mimeType, &storagePath)
	if err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	dir := strings.TrimSpace(h.UploadDir)
	if dir == "" {
		dir = "./uploads"
	}
	fullPath := filepath.Join(dir, filepath.Base(storagePath))
	data, err := os.ReadFile(fullPath)
	if err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Data(http.StatusOK, mimeType, data)
}

// ---------------- 公开标签（仅已发布帖子用过的 Tag 可见可选） ----------------

// GET /backend-api/tags
func (h *Handler) ListTags(c *gin.Context) {
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT tag_id, name, use_count FROM post_tags WHERE published = 1 AND use_count > 0 ORDER BY use_count DESC, name ASC LIMIT 100`,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var tid, name string
		var count int
		if err := rows.Scan(&tid, &name, &count); err == nil {
			items = append(items, gin.H{"tag_id": tid, "name": name, "use_count": count})
		}
	}
	c.JSON(http.StatusOK, gin.H{"tags": items})
}

// ---------------- 帖子流、草稿、详情与发布 ----------------

// GET /backend-api/posts?board=&tag=
func (h *Handler) ListPosts(c *gin.Context) {
	board := strings.TrimSpace(c.Query("board"))
	tagName := strings.TrimSpace(strings.TrimPrefix(c.Query("tag"), "#"))
	viewerID := auth.UserID(c)

	args := []any{}
	where := `p.status = 'active'`
	if board != "" {
		where += ` AND p.board = ?`
		args = append(args, board)
	}
	if tagName != "" {
		where += ` AND EXISTS (
			SELECT 1 FROM post_tag_links l JOIN post_tags t ON t.tag_id = l.tag_id
			WHERE l.post_id = p.post_id AND t.published = 1 AND t.name = ?
		)`
		args = append(args, tagName)
	}
	if viewerID != "" {
		where += ` AND NOT EXISTS (SELECT 1 FROM post_not_interested ni WHERE ni.user_id = ? AND ni.post_id = p.post_id)`
		args = append(args, viewerID)
		where += ` AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_user_id = ? AND b.target_user_id = p.user_id)`
		args = append(args, viewerID)
	}

	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT p.post_id, p.user_id, p.board, p.title, p.body, p.tags_json, p.images_json, p.comment_count, p.created_at,
		        u.display_name, u.name, u.avatar
		 FROM posts p
		 JOIN users u ON u.user_id = p.user_id
		 WHERE `+where+` ORDER BY p.created_at DESC LIMIT 50`,
		args...,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var pid, uid, b, title, body, tagsJSON, imgsJSON string
		var commentCount int
		var createdAt int64
		var dname, uname, avatar sql.NullString
		if err := rows.Scan(&pid, &uid, &b, &title, &body, &tagsJSON, &imgsJSON, &commentCount, &createdAt, &dname, &uname, &avatar); err == nil {
			author := nsPtr(dname)
			if author == nil {
				author = nsPtr(uname)
			}
			items = append(items, gin.H{
				"post_id":       pid,
				"user_id":       uid,
				"author_name":   author,
				"author_handle": nsPtr(uname),
				"avatar":        nsPtr(avatar),
				"board":         b,
				"title":         title,
				"body":          body,
				"tags":          parseTagsJSON(tagsJSON),
				"images":        parseImagesJSON(imgsJSON),
				"comment_count": commentCount,
				"created_at":    createdAt,
			})
		}
	}
	items = h.enrichPostEngagement(c.Request.Context(), viewerID, items)
	c.JSON(http.StatusOK, gin.H{"items": items, "boards": profiles.Boards})
}

func (h *Handler) enrichPostEngagement(ctx context.Context, viewerID string, items []gin.H) []gin.H {
	if len(items) == 0 {
		return items
	}
	ids := make([]string, 0, len(items))
	placeholders := make([]string, 0, len(items))
	args := make([]any, 0, len(items))
	for _, it := range items {
		if pid, ok := it["post_id"].(string); ok && pid != "" {
			ids = append(ids, pid)
			placeholders = append(placeholders, "?")
			args = append(args, pid)
		}
	}
	if len(ids) == 0 {
		return items
	}
	inClause := strings.Join(placeholders, ",")

	likeCounts := make(map[string]int, len(ids))
	if rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT post_id, COUNT(*) FROM post_likes WHERE post_id IN (`+inClause+`) GROUP BY post_id`,
		args...,
	); err == nil {
		defer rows.Close()
		for rows.Next() {
			var pid string
			var cnt int
			if rows.Scan(&pid, &cnt) == nil {
				likeCounts[pid] = cnt
			}
		}
	}

	bookmarkCounts := make(map[string]int, len(ids))
	if rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT post_id, COUNT(*) FROM post_bookmarks WHERE post_id IN (`+inClause+`) GROUP BY post_id`,
		args...,
	); err == nil {
		defer rows.Close()
		for rows.Next() {
			var pid string
			var cnt int
			if rows.Scan(&pid, &cnt) == nil {
				bookmarkCounts[pid] = cnt
			}
		}
	}

	likedByViewer := make(map[string]bool)
	bookmarkedByViewer := make(map[string]bool)
	if viewerID != "" {
		vArgs := append([]any{viewerID}, args...)
		if rows, err := h.Store.DB.QueryContext(ctx,
			`SELECT post_id FROM post_likes WHERE user_id = ? AND post_id IN (`+inClause+`)`,
			vArgs...,
		); err == nil {
			defer rows.Close()
			for rows.Next() {
				var pid string
				if rows.Scan(&pid) == nil {
					likedByViewer[pid] = true
				}
			}
		}
		if rows, err := h.Store.DB.QueryContext(ctx,
			`SELECT post_id FROM post_bookmarks WHERE user_id = ? AND post_id IN (`+inClause+`)`,
			vArgs...,
		); err == nil {
			defer rows.Close()
			for rows.Next() {
				var pid string
				if rows.Scan(&pid) == nil {
					bookmarkedByViewer[pid] = true
				}
			}
		}
	}

	for _, it := range items {
		pid, _ := it["post_id"].(string)
		it["like_count"] = likeCounts[pid]
		it["liked"] = likedByViewer[pid]
		it["bookmark_count"] = bookmarkCounts[pid]
		it["bookmarked"] = bookmarkedByViewer[pid]
	}
	return items
}

// GET /backend-api/posts/drafts (user scope: posts:read)
func (h *Handler) ListDrafts(c *gin.Context) {
	userID := auth.UserID(c)
	rows, err := h.Store.DB.QueryContext(c.Request.Context(),
		`SELECT post_id, board, title, body, tags_json, images_json, created_at, updated_at
		 FROM posts WHERE user_id = ? AND status = 'draft' ORDER BY updated_at DESC, created_at DESC LIMIT 20`,
		userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var pid, b, title, body, tagsJSON, imgsJSON string
		var createdAt, updatedAt int64
		if err := rows.Scan(&pid, &b, &title, &body, &tagsJSON, &imgsJSON, &createdAt, &updatedAt); err == nil {
			items = append(items, gin.H{
				"post_id":    pid,
				"board":      b,
				"title":      title,
				"body":       body,
				"tags":       parseTagsJSON(tagsJSON),
				"images":     parseImagesJSON(imgsJSON),
				"created_at": createdAt,
				"updated_at": updatedAt,
			})
		}
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"drafts": items})
}

// GET /backend-api/posts/:post_id
func (h *Handler) GetPost(c *gin.Context) {
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	viewerID := auth.UserID(c)

	var uid, b, title, body, tagsJSON, imgsJSON, status string
	var commentCount int
	var createdAt, updatedAt int64
	var dname, uname, avatar sql.NullString
	err := h.Store.DB.QueryRowContext(c.Request.Context(),
		`SELECT p.user_id, p.board, p.title, p.body, p.tags_json, p.images_json, p.comment_count, p.status, p.created_at, p.updated_at,
		        u.display_name, u.name, u.avatar
		 FROM posts p
		 JOIN users u ON u.user_id = p.user_id
		 WHERE p.post_id = ?`,
		postID,
	).Scan(&uid, &b, &title, &body, &tagsJSON, &imgsJSON, &commentCount, &status, &createdAt, &updatedAt, &dname, &uname, &avatar)
	if err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	if status != "active" && !(status == "draft" && viewerID == uid) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	author := nsPtr(dname)
	if author == nil {
		author = nsPtr(uname)
	}
	item := gin.H{
		"post_id":       postID,
		"user_id":       uid,
		"author_name":   author,
		"author_handle": nsPtr(uname),
		"avatar":        nsPtr(avatar),
		"board":         b,
		"title":         title,
		"body":          body,
		"tags":          parseTagsJSON(tagsJSON),
		"images":        parseImagesJSON(imgsJSON),
		"comment_count": commentCount,
		"status":        status,
		"created_at":    createdAt,
		"updated_at":    updatedAt,
		"boards":        profiles.Boards,
		"mentions":      h.ResolveMentions(c.Request.Context(), body),
	}
	h.enrichPostEngagement(c.Request.Context(), viewerID, []gin.H{item})
	c.JSON(http.StatusOK, item)
}

type UpsertPostReq struct {
	PostID   string   `json:"post_id"`
	Board    string   `json:"board"`
	Title    string   `json:"title"`
	Body     string   `json:"body"`
	Tags     []string `json:"tags"`
	ImageIDs []string `json:"image_ids"`
	Status   string   `json:"status"` // "active" (默认) | "draft"
}

func ValidateUpsertPost(req *UpsertPostReq) (string, string, string, string, []string, []httpx.FieldError) {
	v := httpx.NewValidator()
	status := strings.TrimSpace(req.Status)
	if status == "" {
		status = "active"
	}
	if status != "active" && status != "draft" {
		v.Add("status", "invalid_enum", "status 只能为 active 或 draft")
	}

	board := strings.TrimSpace(req.Board)
	if board == "" {
		board = "chat"
	}
	if !allowedBoards[board] {
		v.Add("board", "invalid_enum", "板块只能为 chat、med、life 或 sos")
	}

	title := strings.TrimSpace(req.Title)
	body := strings.TrimSpace(req.Body)

	if req.PostID != "" && !id.IsValid(req.PostID, id.Post) {
		v.Add("post_id", "invalid_id", "post_id 必须是合法的 post_ 标识符")
	}

	if status == "active" {
		if title == "" {
			v.Add("title", "required", "发布动态时标题为必填项")
		} else if len([]rune(title)) > 120 {
			v.Add("title", "too_long", "标题最多 120 字")
		}
		if body == "" {
			v.Add("body", "required", "正文不能为空")
		} else if len([]rune(body)) > 10000 {
			v.Add("body", "too_long", "正文最多 10000 字")
		}
	} else {
		// 草稿至少填写标题、正文或上传一张图片
		if title == "" && body == "" && len(req.ImageIDs) == 0 {
			v.Add("title", "required", "草稿至少填写标题、正文或上传图片")
		}
		if len([]rune(title)) > 120 {
			v.Add("title", "too_long", "标题最多 120 字")
		}
		if len([]rune(body)) > 10000 {
			v.Add("body", "too_long", "正文最多 10000 字")
		}
	}

	cleanTags := make([]string, 0, len(req.Tags))
	seenTag := map[string]bool{}
	if len(req.Tags) > 5 {
		v.Add("tags", "too_many", "每篇帖子最多添加 5 个标签")
	}
	for idx, rawTag := range req.Tags {
		t := strings.TrimSpace(strings.TrimPrefix(rawTag, "#"))
		if t == "" {
			v.Add(fmt.Sprintf("tags[%d]", idx), "required", "标签不能为空")
			continue
		}
		if len([]rune(t)) > 20 {
			v.Add(fmt.Sprintf("tags[%d]", idx), "too_long", "单个标签最多 20 字")
			continue
		}
		key := strings.ToLower(t)
		if !seenTag[key] {
			seenTag[key] = true
			cleanTags = append(cleanTags, t)
		}
	}

	if len(req.ImageIDs) > 9 {
		v.Add("image_ids", "too_many", "每篇帖子最多上传 9 张图片")
	}
	for idx, fid := range req.ImageIDs {
		if !id.IsValid(fid, id.File) {
			v.Add(fmt.Sprintf("image_ids[%d]", idx), "invalid_id", "图片 ID 必须是合法的 file_ 标识符")
		}
	}

	return status, board, title, body, cleanTags, v.Errors()
}

// POST /backend-api/posts (user scope: posts:write)
func (h *Handler) UpsertPost(c *gin.Context) {
	userID := auth.UserID(c)
	var req UpsertPostReq
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}
	status, board, title, body, cleanTags, errs := ValidateUpsertPost(&req)
	if len(errs) > 0 {
		httpx.SendValidationErrors(c, errs)
		return
	}

	ctx := c.Request.Context()
	// 校验图片归属并组装 ImageItem
	images := make([]ImageItem, 0, len(req.ImageIDs))
	for idx, fid := range req.ImageIDs {
		var owner, fname string
		err := h.Store.DB.QueryRowContext(ctx,
			`SELECT owner_user_id, filename FROM media_files WHERE file_id = ?`, fid,
		).Scan(&owner, &fname)
		if err != nil || owner != userID {
			httpx.SendValidationErrors(c, []httpx.FieldError{{
				Field:    fmt.Sprintf("image_ids[%d]", idx),
				Location: fmt.Sprintf("body.image_ids[%d]", idx),
				Code:     "not_found",
				Message:  "引用的图片不存在或不属于当前账号",
			}})
			return
		}
		images = append(images, ImageItem{
			FileID:   fid,
			URL:      "/backend-api/files/" + fid,
			Filename: fname,
		})
	}

	tagsRaw, _ := json.Marshal(cleanTags)
	imgsRaw, _ := json.Marshal(images)
	now := time.Now().Unix()

	tx, err := h.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer tx.Rollback()

	postID := req.PostID
	if postID != "" {
		var curOwner, curStatus string
		err := tx.QueryRowContext(ctx, `SELECT user_id, status FROM posts WHERE post_id = ?`, postID).Scan(&curOwner, &curStatus)
		if err != nil || curOwner != userID || curStatus != "draft" {
			httpx.SendDetailError(c, http.StatusNotFound, "not_found")
			return
		}
		createdExpr := now
		if status == "draft" {
			_, err = tx.ExecContext(ctx,
				`UPDATE posts SET board = ?, title = ?, body = ?, tags_json = ?, images_json = ?, updated_at = ? WHERE post_id = ?`,
				board, title, body, string(tagsRaw), string(imgsRaw), now, postID,
			)
		} else {
			_, err = tx.ExecContext(ctx,
				`UPDATE posts SET board = ?, title = ?, body = ?, tags_json = ?, images_json = ?, status = 'active', created_at = ?, updated_at = ? WHERE post_id = ?`,
				board, title, body, string(tagsRaw), string(imgsRaw), createdExpr, now, postID,
			)
		}
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
	} else {
		postID = id.MustNew(id.Post)
		_, err = tx.ExecContext(ctx,
			`INSERT INTO posts (post_id, user_id, board, title, body, tags_json, images_json, attachments_json, comment_count, status, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, ?, ?, ?)`,
			postID, userID, board, title, body, string(tagsRaw), string(imgsRaw), status, now, now,
		)
		if err != nil {
			httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
			return
		}
	}

	// 核心规则：只有正式发布（status == "active"）时才将自定义/已选 Tag 公开进 post_tags 供他人选择！
	if status == "active" {
		for _, tagName := range cleanTags {
			var tagID string
			err := tx.QueryRowContext(ctx, `SELECT tag_id FROM post_tags WHERE name = ?`, tagName).Scan(&tagID)
			if err == sql.ErrNoRows {
				tagID = id.MustNew(id.Tag)
				if _, err := tx.ExecContext(ctx,
					`INSERT INTO post_tags (tag_id, name, created_by, published, use_count, created_at) VALUES (?, ?, ?, 1, 1, ?)`,
					tagID, tagName, userID, now,
				); err != nil {
					httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
					return
				}
			} else if err == nil {
				_, _ = tx.ExecContext(ctx, `UPDATE post_tags SET published = 1, use_count = use_count + 1 WHERE tag_id = ?`, tagID)
			}
			_, _ = tx.ExecContext(ctx, `INSERT IGNORE INTO post_tag_links (post_id, tag_id) VALUES (?, ?)`, postID, tagID)
		}
	}

	if err := tx.Commit(); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}

	if status == "active" {
		h.Store.Audit(ctx, userID, "post_create", postID)
		// 首次发帖一次性奖励 +5 鱼板币（幂等，只发一次）。
		_, _, _ = h.Store.AwardCoins(ctx, userID, "first_post", 5, "once")
		h.notifyMentions(ctx, userID, body, postID, "post", postID, "帖子")
	}
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"post_id":    postID,
		"board":      board,
		"title":      title,
		"body":       body,
		"tags":       cleanTags,
		"images":     images,
		"status":     status,
		"created_at": now,
		"updated_at": now,
	})
}

// DELETE /backend-api/posts/:post_id (user scope: posts:write)
func (h *Handler) DeletePost(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusBadRequest, "invalid_request")
		return
	}
	ctx := c.Request.Context()
	var prevStatus string
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT status FROM posts WHERE post_id = ? AND user_id = ?`, postID, userID).Scan(&prevStatus); err != nil || prevStatus == "deleted" {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE posts SET status = 'deleted', updated_at = ? WHERE post_id = ? AND user_id = ?`, time.Now().Unix(), postID, userID)
	if prevStatus == "active" {
		rows, _ := h.Store.DB.QueryContext(ctx, `SELECT tag_id FROM post_tag_links WHERE post_id = ?`, postID)
		if rows != nil {
			var tids []string
			for rows.Next() {
				var tid string
				if err := rows.Scan(&tid); err == nil {
					tids = append(tids, tid)
				}
			}
			rows.Close()
			for _, tid := range tids {
				_, _ = h.Store.DB.ExecContext(ctx,
					`UPDATE post_tags SET use_count = GREATEST(use_count - 1, 0), published = CASE WHEN use_count <= 1 THEN 0 ELSE published END WHERE tag_id = ?`,
					tid,
				)
			}
		}
		_, _ = h.Store.DB.ExecContext(ctx, `DELETE FROM post_tag_links WHERE post_id = ?`, postID)
		h.Store.Audit(ctx, userID, "post_delete", postID)
	}
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"deleted": true, "post_id": postID})
}

// ---------------- 不感兴趣 & 举报 ----------------

// POST /backend-api/posts/:post_id/not-interested (user scope: posts:write)
func (h *Handler) MarkNotInterested(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	_, _ = h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT IGNORE INTO post_not_interested (user_id, post_id, created_at) VALUES (?, ?, ?)`,
		userID, postID, time.Now().Unix(),
	)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"not_interested": true, "post_id": postID})
}

// DELETE /backend-api/posts/:post_id/not-interested (user scope: posts:write)
func (h *Handler) UndoNotInterested(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	_, _ = h.Store.DB.ExecContext(c.Request.Context(),
		`DELETE FROM post_not_interested WHERE user_id = ? AND post_id = ?`,
		userID, postID,
	)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"not_interested": false, "post_id": postID})
}

// ---------------- 帖子点赞与书签收藏 ----------------

func (h *Handler) ensureActivePost(ctx context.Context, postID string) bool {
	var exists int
	err := h.Store.DB.QueryRowContext(ctx,
		`SELECT 1 FROM posts WHERE post_id = ? AND status = 'active'`,
		postID,
	).Scan(&exists)
	return err == nil && exists == 1
}

// POST /backend-api/posts/:post_id/like (user permission: posts:write)
func (h *Handler) LikePost(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	if !h.ensureActivePost(ctx, postID) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	res, err := h.Store.DB.ExecContext(ctx,
		`INSERT IGNORE INTO post_likes (user_id, post_id, created_at) VALUES (?, ?, ?)`,
		userID, postID, time.Now().Unix(),
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if affected, _ := res.RowsAffected(); affected > 0 && h.Notif != nil {
		var postOwner, postTitle string
		if err := h.Store.DB.QueryRowContext(ctx,
			`SELECT user_id, title FROM posts WHERE post_id = ?`, postID,
		).Scan(&postOwner, &postTitle); err == nil && postOwner != "" && postOwner != userID {
			actorName := h.Notif.ActorDisplayName(ctx, userID)
			snippet := strings.TrimSpace(postTitle)
			if snippet == "" {
				snippet = "你的帖子"
			}
			_, _ = h.Notif.Create(ctx, notifications.CreateInput{
				UserID:      postOwner,
				ActorUserID: userID,
				Category:    notifications.CategoryInteraction,
				EventType:   "post_like",
				Title:       fmt.Sprintf("%s 赞了你的帖子", actorName),
				Body:        snippet,
				Link:        "/feed/" + postID,
				TargetType:  "post",
				TargetID:    postID,
			})
		}
	}
	var count int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM post_likes WHERE post_id = ?`, postID).Scan(&count)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"liked": true, "post_id": postID, "like_count": count})
}

// DELETE /backend-api/posts/:post_id/like (user permission: posts:write)
func (h *Handler) UnlikePost(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	_, err := h.Store.DB.ExecContext(ctx,
		`DELETE FROM post_likes WHERE user_id = ? AND post_id = ?`,
		userID, postID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	var count int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM post_likes WHERE post_id = ?`, postID).Scan(&count)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"liked": false, "post_id": postID, "like_count": count})
}

// POST /backend-api/posts/:post_id/bookmark (user permission: profile:read:self)
func (h *Handler) BookmarkPost(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	if !h.ensureActivePost(ctx, postID) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	_, err := h.Store.DB.ExecContext(ctx,
		`INSERT IGNORE INTO post_bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)`,
		userID, postID, time.Now().Unix(),
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	var count int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM post_bookmarks WHERE post_id = ?`, postID).Scan(&count)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"bookmarked": true, "post_id": postID, "bookmark_count": count})
}

// DELETE /backend-api/posts/:post_id/bookmark (user permission: profile:read:self)
func (h *Handler) UnbookmarkPost(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	_, err := h.Store.DB.ExecContext(ctx,
		`DELETE FROM post_bookmarks WHERE user_id = ? AND post_id = ?`,
		userID, postID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	var count int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM post_bookmarks WHERE post_id = ?`, postID).Scan(&count)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"bookmarked": false, "post_id": postID, "bookmark_count": count})
}

// GET /backend-api/bookmarks (user permission: profile:read:self)
func (h *Handler) ListBookmarks(c *gin.Context) {
	userID := auth.UserID(c)
	ctx := c.Request.Context()
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT p.post_id, p.user_id, p.board, p.title, p.body, p.tags_json, p.images_json, p.comment_count, p.created_at,
		        b.created_at AS bookmarked_at, u.display_name, u.name, u.avatar
		 FROM post_bookmarks b
		 JOIN posts p ON p.post_id = b.post_id
		 JOIN users u ON u.user_id = p.user_id
		 WHERE b.user_id = ? AND p.status = 'active'
		 ORDER BY b.created_at DESC
		 LIMIT 100`,
		userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var pid, uid, board, title, body, tagsJSON, imgsJSON string
		var commentCount int
		var createdAt, bookmarkedAt int64
		var dname, uname, avatar sql.NullString
		if err := rows.Scan(&pid, &uid, &board, &title, &body, &tagsJSON, &imgsJSON, &commentCount, &createdAt, &bookmarkedAt, &dname, &uname, &avatar); err == nil {
			author := nsPtr(dname)
			if author == nil {
				author = nsPtr(uname)
			}
			items = append(items, gin.H{
				"post_id":       pid,
				"user_id":       uid,
				"author_name":   author,
				"author_handle": nsPtr(uname),
				"avatar":        nsPtr(avatar),
				"board":         board,
				"title":         title,
				"body":          body,
				"tags":          parseTagsJSON(tagsJSON),
				"images":        parseImagesJSON(imgsJSON),
				"comment_count": commentCount,
				"created_at":    createdAt,
				"bookmarked_at": bookmarkedAt,
			})
		}
	}
	items = h.enrichPostEngagement(ctx, userID, items)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"items": items, "boards": profiles.Boards})
}

// POST /backend-api/reports (user scope: social:write)
func (h *Handler) CreateReport(c *gin.Context) {
	userID := auth.UserID(c)
	if r := ratelimit.Allow(c.Request.Context(), h.Store.Redis, h.Store.RedisPrefix,
		"report:"+userID, 30, 24*time.Hour); !r.Allowed {
		httpx.SendRateLimited(c, r.RetryAfter, "举报提交得太频繁，请稍后再试。")
		return
	}
	var req struct {
		TargetType string `json:"target_type"`
		TargetID   string `json:"target_id"`
		Reason     string `json:"reason"`
		Detail     string `json:"detail"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}

	v := httpx.NewValidator()
	tType := strings.TrimSpace(req.TargetType)
	if tType != "post" && tType != "comment" && tType != "user" {
		v.Add("target_type", "invalid_enum", "target_type 只能为 post、comment 或 user")
	}
	tID := strings.TrimSpace(req.TargetID)
	switch tType {
	case "post":
		if !id.IsValid(tID, id.Post) {
			v.Add("target_id", "invalid_id", "举报帖子时 target_id 必须是合法的 post_ 标识符")
		}
	case "comment":
		if !id.IsValid(tID, id.Cmt) {
			v.Add("target_id", "invalid_id", "举报评论时 target_id 必须是合法的 cmt_ 标识符")
		}
	case "user":
		if !id.IsValid(tID, id.User) {
			v.Add("target_id", "invalid_id", "举报用户时 target_id 必须是合法的 user_ 标识符")
		}
	}
	reason := strings.TrimSpace(req.Reason)
	if !allowedReportReasons[reason] {
		v.Add("reason", "invalid_enum", "请选择有效的举报原因（scam/harassment/spam/rules/other）")
	}
	detail := strings.TrimSpace(req.Detail)
	if len([]rune(detail)) > 500 {
		v.Add("detail", "too_long", "补充说明最多 500 字")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	reportID := id.MustNew(id.Rpt)
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(c.Request.Context(),
		`INSERT INTO reports (report_id, reporter_user_id, target_type, target_id, reason, detail, status, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
		reportID, userID, tType, tID, reason, detail, now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusConflict, "你已经举报过这条内容，我们会尽快处理。")
		return
	}
	h.Store.Audit(c.Request.Context(), userID, "report", tType+":"+tID)
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{"report_id": reportID, "status": "open"})
}

// ---------------- 评论串（Threaded Comments，不视作独立帖子） ----------------

// GET /backend-api/posts/:post_id/comments
func (h *Handler) ListComments(c *gin.Context) {
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	viewerID := auth.UserID(c)
	rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT c.cmt_id, c.parent_cmt_id, c.root_cmt_id, c.reply_to_user_id, c.user_id, c.body, c.created_at,
		        u.display_name, u.name, u.avatar,
		        ru.display_name, ru.name
		 FROM post_comments c
		 JOIN users u ON u.user_id = c.user_id
		 JOIN posts p ON p.post_id = c.post_id AND p.status = 'active'
		 LEFT JOIN users ru ON ru.user_id = c.reply_to_user_id
		 WHERE c.post_id = ? AND c.status = 'active'
		 ORDER BY c.created_at ASC LIMIT 500`,
		postID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	defer rows.Close()

	items := make([]gin.H, 0)
	for rows.Next() {
		var cid, uid, body string
		var parentID, rootID, replyToUID sql.NullString
		var createdAt int64
		var dname, uname, avatar, rdname, runame sql.NullString
		if err := rows.Scan(&cid, &parentID, &rootID, &replyToUID, &uid, &body, &createdAt, &dname, &uname, &avatar, &rdname, &runame); err == nil {
			author := nsPtr(dname)
			if author == nil {
				author = nsPtr(uname)
			}
			replyName := nsPtr(rdname)
			if replyName == nil {
				replyName = nsPtr(runame)
			}
			items = append(items, gin.H{
				"cmt_id":           cid,
				"post_id":          postID,
				"parent_cmt_id":    nsPtr(parentID),
				"root_cmt_id":      nsPtr(rootID),
				"reply_to_user_id": nsPtr(replyToUID),
				"reply_to_name":    replyName,
				"user_id":          uid,
				"author_name":      author,
				"author_handle":    nsPtr(uname),
				"avatar":           nsPtr(avatar),
				"body":             body,
				"mentions":         h.ResolveMentions(ctx, body),
				"created_at":       createdAt,
			})
		}
	}
	items = h.enrichCommentLikes(ctx, viewerID, items)
	c.JSON(http.StatusOK, gin.H{"comments": items})
}

// POST /backend-api/posts/:post_id/comments (user scope: posts:write)
func (h *Handler) CreateComment(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	if !id.IsValid(postID, id.Post) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	var req struct {
		ParentCmtID string `json:"parent_cmt_id"`
		Body        string `json:"body"`
	}
	if !httpx.BindJSONStrict(c, &req, true) {
		return
	}

	v := httpx.NewValidator()
	body := strings.TrimSpace(req.Body)
	if body == "" {
		v.Add("body", "required", "评论内容不能为空")
	} else if len([]rune(body)) > 1000 {
		v.Add("body", "too_long", "评论内容最多 1000 字")
	}
	parentID := strings.TrimSpace(req.ParentCmtID)
	if parentID != "" && !id.IsValid(parentID, id.Cmt) {
		v.Add("parent_cmt_id", "invalid_id", "parent_cmt_id 必须是合法的 cmt_ 标识符")
	}
	if v.HasErrors() {
		httpx.SendValidationErrors(c, v.Errors())
		return
	}

	ctx := c.Request.Context()
	var postStatus, postOwner, postTitle string
	if err := h.Store.DB.QueryRowContext(ctx, `SELECT status, user_id, title FROM posts WHERE post_id = ?`, postID).Scan(&postStatus, &postOwner, &postTitle); err != nil || postStatus != "active" {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	var parentArg, rootArg, replyToArg sql.NullString
	if parentID != "" {
		var pPost, pOwner string
		var pRoot sql.NullString
		err := h.Store.DB.QueryRowContext(ctx,
			`SELECT post_id, user_id, root_cmt_id FROM post_comments WHERE cmt_id = ? AND status = 'active'`,
			parentID,
		).Scan(&pPost, &pOwner, &pRoot)
		if err != nil || pPost != postID {
			httpx.SendValidationErrors(c, []httpx.FieldError{{
				Field:    "parent_cmt_id",
				Location: "body.parent_cmt_id",
				Code:     "not_found",
				Message:  "要回复的评论不存在或不属于当前帖子",
			}})
			return
		}
		parentArg = sql.NullString{String: parentID, Valid: true}
		if pRoot.Valid && pRoot.String != "" {
			rootArg = pRoot
		} else {
			rootArg = sql.NullString{String: parentID, Valid: true}
		}
		replyToArg = sql.NullString{String: pOwner, Valid: true}
	}

	cmtID := id.MustNew(id.Cmt)
	now := time.Now().Unix()
	_, err := h.Store.DB.ExecContext(ctx,
		`INSERT INTO post_comments (cmt_id, post_id, parent_cmt_id, root_cmt_id, reply_to_user_id, user_id, body, status, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
		cmtID, postID, parentArg, rootArg, replyToArg, userID, body, now,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	_, _ = h.Store.DB.ExecContext(ctx, `UPDATE posts SET comment_count = comment_count + 1 WHERE post_id = ?`, postID)
	// 首次评论一次性奖励 +2 鱼板币（幂等，只发一次）。
	_, _, _ = h.Store.AwardCoins(ctx, userID, "first_comment", 2, "once")
	if h.Notif != nil {
		actorName := h.Notif.ActorDisplayName(ctx, userID)
		replyTarget := ""
		if replyToArg.Valid && replyToArg.String != "" && replyToArg.String != userID {
			replyTarget = replyToArg.String
			_, _ = h.Notif.Create(ctx, notifications.CreateInput{
				UserID:      replyTarget,
				ActorUserID: userID,
				Category:    notifications.CategoryInteraction,
				EventType:   "comment_reply",
				Title:       fmt.Sprintf("%s 回复了你的评论", actorName),
				Body:        body,
				Link:        "/feed/" + postID,
				TargetType:  "comment",
				TargetID:    cmtID,
			})
		}
		if postOwner != "" && postOwner != userID && postOwner != replyTarget {
			titleLabel := strings.TrimSpace(postTitle)
			if titleLabel == "" {
				titleLabel = "你的帖子"
			}
			_, _ = h.Notif.Create(ctx, notifications.CreateInput{
				UserID:      postOwner,
				ActorUserID: userID,
				Category:    notifications.CategoryInteraction,
				EventType:   "post_comment",
				Title:       fmt.Sprintf("%s 评论了《%s》", actorName, titleLabel),
				Body:        body,
				Link:        "/feed/" + postID,
				TargetType:  "post",
				TargetID:    postID,
			})
		}
		h.notifyMentions(ctx, userID, body, postID, "comment", cmtID, "评论", replyTarget, postOwner)
	}
	httpx.NoStore(c)
	c.JSON(http.StatusCreated, gin.H{
		"cmt_id":        cmtID,
		"post_id":       postID,
		"parent_cmt_id": nsPtr(parentArg),
		"root_cmt_id":   nsPtr(rootArg),
		"body":          body,
		"created_at":    now,
	})
}

// DELETE /backend-api/posts/:post_id/comments/:cmt_id (user scope: posts:write)
func (h *Handler) DeleteComment(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	cmtID := c.Param("cmt_id")
	if !id.IsValid(postID, id.Post) || !id.IsValid(cmtID, id.Cmt) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	res, err := h.Store.DB.ExecContext(c.Request.Context(),
		`UPDATE post_comments SET status = 'deleted' WHERE cmt_id = ? AND post_id = ? AND user_id = ? AND status = 'active'`,
		cmtID, postID, userID,
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	_, _ = h.Store.DB.ExecContext(c.Request.Context(), `UPDATE posts SET comment_count = GREATEST(comment_count - 1, 0) WHERE post_id = ?`, postID)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"deleted": true, "cmt_id": cmtID})
}

func (h *Handler) enrichCommentLikes(ctx context.Context, viewerID string, items []gin.H) []gin.H {
	if len(items) == 0 {
		return items
	}
	cmtIDs := make([]string, 0, len(items))
	args := make([]any, 0, len(items))
	placeholders := make([]string, 0, len(items))
	for _, it := range items {
		cid, _ := it["cmt_id"].(string)
		if cid == "" {
			continue
		}
		cmtIDs = append(cmtIDs, cid)
		args = append(args, cid)
		placeholders = append(placeholders, "?")
	}
	if len(cmtIDs) == 0 {
		return items
	}
	inClause := strings.Join(placeholders, ",")

	likeCounts := make(map[string]int, len(cmtIDs))
	if rows, err := h.Store.DB.QueryContext(ctx,
		`SELECT cmt_id, COUNT(*) FROM comment_likes WHERE cmt_id IN (`+inClause+`) GROUP BY cmt_id`,
		args...,
	); err == nil {
		for rows.Next() {
			var cid string
			var cnt int
			if err := rows.Scan(&cid, &cnt); err == nil {
				likeCounts[cid] = cnt
			}
		}
		_ = rows.Close()
	}

	viewerLiked := make(map[string]bool)
	if viewerID != "" {
		vArgs := append([]any{viewerID}, args...)
		if rows, err := h.Store.DB.QueryContext(ctx,
			`SELECT cmt_id FROM comment_likes WHERE user_id = ? AND cmt_id IN (`+inClause+`)`,
			vArgs...,
		); err == nil {
			for rows.Next() {
				var cid string
				if err := rows.Scan(&cid); err == nil {
					viewerLiked[cid] = true
				}
			}
			_ = rows.Close()
		}
	}

	for _, it := range items {
		cid, _ := it["cmt_id"].(string)
		it["like_count"] = likeCounts[cid]
		it["liked"] = viewerLiked[cid]
	}
	return items
}

// POST /backend-api/posts/:post_id/comments/:cmt_id/like (user permission: posts:write)
func (h *Handler) LikeComment(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	cmtID := c.Param("cmt_id")
	if !id.IsValid(postID, id.Post) || !id.IsValid(cmtID, id.Cmt) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	var cmtOwner, cmtBody string
	if err := h.Store.DB.QueryRowContext(ctx,
		`SELECT user_id, body FROM post_comments WHERE cmt_id = ? AND post_id = ? AND status = 'active'`,
		cmtID, postID,
	).Scan(&cmtOwner, &cmtBody); err != nil {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}

	res, err := h.Store.DB.ExecContext(ctx,
		`INSERT IGNORE INTO comment_likes (user_id, cmt_id, created_at) VALUES (?, ?, ?)`,
		userID, cmtID, time.Now().Unix(),
	)
	if err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	if affected, _ := res.RowsAffected(); affected > 0 && h.Notif != nil && cmtOwner != "" && cmtOwner != userID {
		actorName := h.Notif.ActorDisplayName(ctx, userID)
		_, _ = h.Notif.Create(ctx, notifications.CreateInput{
			UserID:      cmtOwner,
			ActorUserID: userID,
			Category:    notifications.CategoryInteraction,
			EventType:   "comment_like",
			Title:       fmt.Sprintf("%s 赞了你的评论", actorName),
			Body:        cmtBody,
			Link:        "/feed/" + postID,
			TargetType:  "comment",
			TargetID:    cmtID,
		})
	}
	var count int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM comment_likes WHERE cmt_id = ?`, cmtID).Scan(&count)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"liked": true, "post_id": postID, "cmt_id": cmtID, "like_count": count})
}

// DELETE /backend-api/posts/:post_id/comments/:cmt_id/like (user permission: posts:write)
func (h *Handler) UnlikeComment(c *gin.Context) {
	userID := auth.UserID(c)
	postID := c.Param("post_id")
	cmtID := c.Param("cmt_id")
	if !id.IsValid(postID, id.Post) || !id.IsValid(cmtID, id.Cmt) {
		httpx.SendDetailError(c, http.StatusNotFound, "not_found")
		return
	}
	ctx := c.Request.Context()
	if _, err := h.Store.DB.ExecContext(ctx,
		`DELETE FROM comment_likes WHERE user_id = ? AND cmt_id = ?`,
		userID, cmtID,
	); err != nil {
		httpx.SendDetailError(c, http.StatusInternalServerError, "internal_error")
		return
	}
	var count int
	_ = h.Store.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM comment_likes WHERE cmt_id = ?`, cmtID).Scan(&count)
	httpx.NoStore(c)
	c.JSON(http.StatusOK, gin.H{"liked": false, "post_id": postID, "cmt_id": cmtID, "like_count": count})
}
