package store

import (
	"context"
	"testing"
	"time"
)

func TestClaimLogoutTokenJTIReplayProtection(t *testing.T) {
	st := &Store{}
	ctx := context.Background()

	claimed, err := st.ClaimLogoutTokenJTI(ctx, "https://auth.mtf.mom/realms/prod/", "jti-001", time.Minute)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !claimed {
		t.Fatalf("expected first claim to succeed")
	}

	// Trailing slash normalized to same issuer => replay must be rejected.
	claimedAgain, err := st.ClaimLogoutTokenJTI(ctx, "https://auth.mtf.mom/realms/prod", "jti-001", time.Minute)
	if err != nil {
		t.Fatalf("unexpected error on replay: %v", err)
	}
	if claimedAgain {
		t.Fatalf("expected replayed jti to be rejected")
	}

	// Different jti under same issuer => allowed.
	claimedNew, err := st.ClaimLogoutTokenJTI(ctx, "https://auth.mtf.mom/realms/prod", "jti-002", time.Minute)
	if err != nil {
		t.Fatalf("unexpected error on new jti: %v", err)
	}
	if !claimedNew {
		t.Fatalf("expected distinct jti to be accepted")
	}

	// Same jti under a different issuer => allowed.
	claimedOtherIssuer, err := st.ClaimLogoutTokenJTI(ctx, "https://other.example/realms/prod", "jti-001", time.Minute)
	if err != nil {
		t.Fatalf("unexpected error on other issuer: %v", err)
	}
	if !claimedOtherIssuer {
		t.Fatalf("expected same jti under different issuer to be accepted")
	}
}
