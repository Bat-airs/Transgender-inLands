package posts

import (
	"reflect"
	"testing"
)

func TestExtractMentionTokens(t *testing.T) {
	got := ExtractMentionTokens("你好 @Luminet2023，也叫一下 @纳西妲! 邮箱 test@example.com 不算，重复 @luminet2023 去重。")
	want := []string{"Luminet2023", "纳西妲"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ExtractMentionTokens() = %#v, want %#v", got, want)
	}

	// 最多提取 10 个去重提及
	many := ExtractMentionTokens("@u1 @u2 @u3 @u4 @u5 @u6 @u7 @u8 @u9 @u10 @u11 @u12")
	if len(many) != 10 {
		t.Fatalf("expected cap at 10 mentions, got %d", len(many))
	}
}
