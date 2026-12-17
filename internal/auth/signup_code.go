package auth

import (
	"context"
	"crypto/rand"
	"fmt"
	"math/big"
	"net/mail"
	"strings"
	"time"

	"github.com/OpenTodoApp/opentodo/internal/ids"
)

const SignupCodeTTL = 10 * time.Minute

// SetCodeSignup is called once at startup. This is distinct from allowSignup:
// an unavailable mail transport must never admit unverified users.
func (s *Service) SetCodeSignup(enabled bool) { s.codeSignup = enabled && !s.allowSignup }

// SignupAddress accepts one bare mailbox, not a display name or address list.
// The exact same normalized address is used for delivery, limiting and storage.
func SignupAddress(raw string) (string, error) {
	email := normalizeEmail(raw)
	if len(email) > 254 || strings.ContainsAny(raw, "\r\n\x00") {
		return "", ErrInvalidEmail
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Name != "" || addr.Address != email {
		return "", ErrInvalidEmail
	}
	return email, nil
}

// Code and challenge are sent by different channels. A link token hash can
// never equal a code digest, even given both halves. Neither half is persisted.
func codeDigest(email, challenge, code string) string {
	return "code:" + hashToken(normalizeEmail(email)+"\x00"+challenge+"\x00"+code)
}

type SignupChallenge struct {
	Challenge string
	Code      string
	Existing  bool
}

func (s *Service) BeginSignupCode(ctx context.Context, email, password string) (SignupChallenge, error) {
	if !s.codeSignup {
		return SignupChallenge{}, ErrSignupClosed
	}
	email, err := SignupAddress(email)
	if err != nil {
		return SignupChallenge{}, err
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return SignupChallenge{}, err
	}
	c := SignupChallenge{Challenge: ids.Secret(24), Code: fmt.Sprintf("%06d", n.Int64())}
	c.Existing, err = s.beginSignup(ctx, email, "", password, "zh", codeDigest(email, c.Challenge, c.Code), SignupCodeTTL)
	if err != nil {
		return SignupChallenge{}, err
	}
	if c.Existing {
		c.Code = ""
	}
	return c, nil
}

// CancelSignupCode can only revoke this delivery, never a later resend.
func (s *Service) CancelSignupCode(ctx context.Context, email string, c SignupChallenge) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM signup_verifications WHERE token_hash = ?", codeDigest(email, c.Challenge, c.Code))
	return err
}

func (s *Service) CompleteSignupCode(ctx context.Context, email, challenge, code string) (*User, error) {
	if _, err := SignupAddress(email); err != nil || len(challenge) != 32 || len(code) != 6 || strings.Trim(code, "0123456789") != "" {
		return nil, ErrVerificationInvalid
	}
	return s.completeSignup(ctx, codeDigest(email, challenge, code), s.codeSignup)
}
