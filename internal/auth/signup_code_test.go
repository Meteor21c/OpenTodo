package auth

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestSignupCodesBoundAndSingleUse(t *testing.T) {
	s, db := newService(t, false)
	ctx := context.Background()
	owner := mustOwner(t, s)
	now := time.Now()
	s.SetClock(func() time.Time { return now })
	const addr = "new@example.com"
	const pw = "a long enough password"
	if _, err := s.BeginSignupCode(ctx, addr, pw); !errors.Is(err, ErrSignupClosed) {
		t.Fatal("disabled signup accepted")
	}
	s.SetCodeSignup(true)
	if _, err := s.Register(ctx, addr, "", pw, ""); !errors.Is(err, ErrSignupClosed) {
		t.Fatal("ordinary registration must stay closed")
	}
	for _, bad := range []string{"", "First <person@example.com>", "a@example.com,b@example.com", "test@example.com\r\n", "a\x00@example.com", "a@example.com (alias)"} {
		if _, err := SignupAddress(bad); !errors.Is(err, ErrInvalidEmail) {
			t.Fatal("accepted a non-bare address")
		}
	}
	begin := func() SignupChallenge {
		t.Helper()
		c, err := s.BeginSignupCode(ctx, " New@Example.com ", pw)
		if err != nil || c.Existing || len(c.Challenge) != 32 || len(c.Code) != 6 {
			t.Fatal("begin signup", err)
		}
		return c
	}
	invalid := func(email string, c SignupChallenge) {
		t.Helper()
		if _, err := s.CompleteSignupCode(ctx, email, c.Challenge, c.Code); !errors.Is(err, ErrVerificationInvalid) {
			t.Fatal("accepted invalid signup", err)
		}
	}
	first := begin()
	if _, err := s.PreviewSignup(ctx, first.Challenge); !errors.Is(err, ErrVerificationInvalid) {
		t.Fatal("challenge acted as a link")
	}
	invalid(owner.Email, first)
	invalid(addr, SignupChallenge{Challenge: first.Challenge, Code: "abcdef"})
	now = now.Add(SignupCodeTTL)
	invalid(addr, first)
	first = begin()
	second := begin()
	invalid(addr, first)
	if err := s.CancelSignupCode(ctx, addr, first); err != nil {
		t.Fatal(err)
	}
	var digest string
	if err := db.QueryRow("SELECT token_hash FROM signup_verifications WHERE email = ?", addr).Scan(&digest); err != nil || digest != codeDigest(addr, second.Challenge, second.Code) {
		t.Fatal("bad digest")
	}
	u, err := s.CompleteSignupCode(ctx, "NEW@example.com", second.Challenge, second.Code)
	if err != nil || u.Role != "member" || u.Email != addr {
		t.Fatal("sign up", err)
	}
	invalid(addr, second)
	if _, err := s.Authenticate(ctx, addr, pw); err != nil {
		t.Fatal(err)
	}
	if c, err := s.BeginSignupCode(ctx, addr, "a different password"); err != nil || !c.Existing || c.Code != "" || len(c.Challenge) != 32 {
		t.Fatal("existing account changed")
	}
	if _, err := s.Authenticate(ctx, addr, pw); err != nil {
		t.Fatal("existing password changed")
	}
}

func TestSignupCodeCannotGrantOwner(t *testing.T) {
	s, _ := newService(t, false)
	mustOwner(t, s)
	s.SetCodeSignup(true)
	ctx := context.Background()
	c, err := s.BeginSignupCode(ctx, "code@example.com", "a long enough password")
	if err != nil {
		t.Fatal(err)
	}
	s.SetCodeSignup(false)
	if _, err := s.CompleteSignupCode(ctx, "code@example.com", c.Challenge, c.Code); !errors.Is(err, ErrSignupClosed) {
		t.Fatal("accepted after shutdown")
	}
}
