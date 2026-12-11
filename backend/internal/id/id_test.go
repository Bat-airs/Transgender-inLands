package id

import "testing"

func TestPublicIdentifiers(t *testing.T) {
	u := MustNew(User)
	if !IsValid(u, User) {
		t.Fatalf("expected valid user id, got %q", u)
	}
	if IsValid(u, Sess) {
		t.Fatalf("wrong prefix should fail")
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
