package posts

import (
	"testing"

	"github.com/luminet2023/transgender-inlands/backend/internal/id"
)

func TestValidateUpsertPost(t *testing.T) {
	// 正式发帖缺少必填标题 → 422 指出 title
	_, _, _, _, _, errs := ValidateUpsertPost(&UpsertPostReq{
		Board:  "chat",
		Title:  "",
		Body:   "正文内容",
		Status: "active",
	})
	if len(errs) != 1 || errs[0].Field != "title" {
		t.Fatalf("expected required title error, got %+v", errs)
	}

	// 保存草稿允许暂不填标题（只要有正文），同时去重自定义标签
	status, _, _, _, tags, errs := ValidateUpsertPost(&UpsertPostReq{
		Board:  "life",
		Title:  "",
		Body:   "草稿内容",
		Tags:   []string{"#日常", "日常", "HRT笔记"},
		Status: "draft",
	})
	if len(errs) != 0 || status != "draft" || len(tags) != 2 {
		t.Fatalf("expected valid draft with 2 unique tags, got status=%s tags=%v errs=%+v", status, tags, errs)
	}

	// 非法图片 ID 与过多标签 → 422 逐字段指出
	_, _, _, _, _, errs = ValidateUpsertPost(&UpsertPostReq{
		Board:    "chat",
		Title:    "有效标题",
		Body:     "有效正文",
		Tags:     []string{"a", "b", "c", "d", "e", "f"},
		ImageIDs: []string{id.MustNew(id.File), "bad-id"},
		Status:   "active",
	})
	if len(errs) != 2 || errs[0].Field != "tags" || errs[1].Field != "image_ids[1]" {
		t.Fatalf("expected tags & image_ids[1] errors, got %+v", errs)
	}
}
