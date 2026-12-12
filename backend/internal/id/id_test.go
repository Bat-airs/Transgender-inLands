package id

import (
	"strings"
	"testing"
)

func TestPublicIdentifiers(t *testing.T) {
	u := MustNew(User)
	if !IsValid(u, User) {
		t.Fatalf("expected valid user id, got %q", u)
	}
	if IsValid(u, Sess) {
		t.Fatalf("wrong prefix should fail")
	}

	// 验证新生成的 Base62 标识符覆盖数字、大写字母与小写字母（不会退化为纯小写 hex）
	var hasUpper, hasLower, hasDigit bool
	for i := 0; i < 32; i++ {
		generated := MustNew(Post)
		if !IsValid(generated, Post) {
			t.Fatalf("expected valid post id, got %q", generated)
		}
		_, suffix, _ := strings.Cut(generated, "_")
		if len(suffix) != suffixLength {
			t.Fatalf("expected suffix length %d, got %d (%q)", suffixLength, len(suffix), generated)
		}
		for j := 0; j < len(suffix); j++ {
			c := suffix[j]
			switch {
			case c >= 'A' && c <= 'Z':
				hasUpper = true
			case c >= 'a' && c <= 'z':
				hasLower = true
			case c >= '0' && c <= '9':
				hasDigit = true
			}
		}
	}
	if !hasUpper || !hasLower || !hasDigit {
		t.Fatalf("expected Base62 identifiers to cover upper/lower/digit, got upper=%v lower=%v digit=%v", hasUpper, hasLower, hasDigit)
	}

	// 保持兼容历史已入库的 32 位小写 hex 标识符
	if !IsValid("user_c1521f53522b60fdd6cc710d47ad1967", User) {
		t.Fatalf("expected legacy 32-char hex identifier to remain valid")
	}

	badCases := []string{
		"",
		"12345",
		"550e8400-e29b-41d4-a716-446655440000",
		"unknown_0123456789abcdef",
		"user_short",
		"user_0123456789abcdef\n",
		" user_0123456789abcdef",
		"user_0123456789abcdef!",
	}
	for _, bad := range badCases {
		if IsValid(bad, User) || IsAnyRegistered(bad) {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}
}
