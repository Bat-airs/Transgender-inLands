package totp

import (
	"strings"
	"testing"
	"time"
)

// RFC 6238 Appendix B 的 SHA-1 测试向量（密钥 "12345678901234567890"），
// 取 8 位结果的后 6 位。
func TestCodeRFC6238Vectors(t *testing.T) {
	secret := "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" // ASCII "12345678901234567890"
	cases := []struct {
		unix int64
		want string
	}{
		{59, "287082"},
		{1111111109, "081804"},
		{1111111111, "050471"},
		{1234567890, "005924"},
		{2000000000, "279037"},
		{20000000000, "353130"},
	}
	for _, c := range cases {
		got, err := Code(secret, time.Unix(c.unix, 0))
		if err != nil {
			t.Fatalf("Code(%d): %v", c.unix, err)
		}
		if got != c.want {
			t.Fatalf("Code(%d) = %s, want %s", c.unix, got, c.want)
		}
	}
}

func TestVerifyWindowAndFormat(t *testing.T) {
	secret, err := NewSecret()
	if err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_760_000_000, 0)
	code, err := Code(secret, now)
	if err != nil {
		t.Fatal(err)
	}
	if !Verify(secret, code, now) {
		t.Fatal("current code should verify")
	}
	if !Verify(secret, code, now.Add(Step)) {
		t.Fatal("previous step code should verify within window")
	}
	if Verify(secret, code, now.Add(3*Step)) {
		t.Fatal("code 3 steps away must not verify")
	}
	if Verify(secret, "12345", now) || Verify(secret, "abcdef", now) {
		t.Fatal("malformed codes must not verify")
	}
	if Verify(secret, code, now.Add(-3*Step)) {
		t.Fatal("stale code must not verify")
	}
}

func TestSecretsAreBase32AndURI(t *testing.T) {
	secret, err := NewSecret()
	if err != nil {
		t.Fatal(err)
	}
	if len(secret) != 32 {
		t.Fatalf("secret length = %d, want 32 base32 chars", len(secret))
	}
	if strings.ToUpper(secret) != secret {
		t.Fatal("secret should be uppercase")
	}
	uri := URI(secret, "a@b.c", "MTF群岛")
	if !strings.HasPrefix(uri, "otpauth://totp/") {
		t.Fatalf("bad uri: %s", uri)
	}
	if !strings.Contains(uri, "secret="+secret) {
		t.Fatalf("uri missing secret: %s", uri)
	}
	// 空格/小写/补全符都应能解码。
	if _, err := decodeSecret(strings.ToLower(secret) + "=="); err != nil {
		t.Fatalf("normalize failed: %v", err)
	}
}

func TestRecoveryCodes(t *testing.T) {
	plain, hashes, err := NewRecoveryCodes(RecoveryCodeCount, "salt")
	if err != nil {
		t.Fatal(err)
	}
	if len(plain) != RecoveryCodeCount || len(hashes) != RecoveryCodeCount {
		t.Fatalf("want %d codes, got %d/%d", RecoveryCodeCount, len(plain), len(hashes))
	}
	seen := map[string]bool{}
	for i, code := range plain {
		if seen[code] {
			t.Fatalf("duplicate recovery code %s", code)
		}
		seen[code] = true
		if len(code) != 9 || code[4] != '-' {
			t.Fatalf("bad recovery code shape: %q", code)
		}
		if hashes[i] != HashRecoveryCode(code, "salt") {
			t.Fatal("hash mismatch")
		}
		// 大小写与分隔符不敏感
		if hashes[i] != HashRecoveryCode(strings.ToLower(code), "salt") {
			t.Fatal("hash should normalize case/dashes")
		}
		if hashes[i] != HashRecoveryCode(strings.ReplaceAll(code, "-", ""), "salt") {
			t.Fatal("hash should normalize dash removal")
		}
	}
	if HashRecoveryCode(plain[0], "other-salt") == hashes[0] {
		t.Fatal("salt must affect the hash")
	}
}
