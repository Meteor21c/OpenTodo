package httpapi

import (
	"context"
	"errors"
	"net/http"

	"github.com/OpenTodoApp/opentodo/internal/audit"
	"github.com/OpenTodoApp/opentodo/internal/auth"
	"github.com/OpenTodoApp/opentodo/internal/mail"
)

func (s *Server) codeSignupAvailable(ctx context.Context) bool {
	return s.cfg.MeteorEmailSignup && !s.hosted && !s.cfg.Demo && s.demo == nil && !s.auth.OpenSignup() &&
		s.cfg.Origin() != "" && s.mail.SignupEnabled(ctx)
}

func (s *Server) sendSignupCode(w http.ResponseWriter, r *http.Request, c registrationCredentials) {
	email, err := auth.SignupAddress(c.Email)
	if err != nil {
		writeError(w, 400, "invalid_email", "enter one email address")
		return
	}
	if err := auth.CheckPasswordPolicy(c.Password); err != nil {
		writeError(w, 400, "invalid_password", err.Error())
		return
	}
	ctx := context.WithoutCancel(r.Context())
	msg := mail.Message{Kind: mail.KindVerifySignup, To: email, Lang: "zh", Origin: s.cfg.Origin(),
		Vars: mail.Vars{CodeSignup: true, Expiry: auth.SignupCodeTTL}}
	if !s.signupSendLimiter.allow(email) {
		refuseLimited(w, s.signupSendLimiter, email, "wait before requesting another code")
		return
	}
	if s.mail.Limited(ctx, msg) {
		writeError(w, 429, "signup_mail_limit", "too many messages, try later")
		return
	}
	pending, err := s.auth.BeginSignupCode(ctx, email, c.Password)
	if err != nil {
		s.internal(w, err)
		return
	}
	msg.Vars.Existing, msg.Vars.SignupCode = pending.Existing, pending.Code
	if err := s.mail.Send(ctx, msg); err != nil {
		if !pending.Existing {
			if err := s.auth.CancelSignupCode(ctx, email, pending); err != nil {
				s.log.Error("discard unsent signup code", "err", err)
			}
		}
		writeError(w, 503, "signup_unavailable", "cannot deliver verification email")
		return
	}
	// The challenge is random and indistinguishable even for an existing
	// account. No secret is sent in the URL, and no code is returned here.
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 202, map[string]any{"verificationRequired": true, "signupChallenge": pending.Challenge})
}

func (s *Server) confirmSignupCode(w http.ResponseWriter, r *http.Request, c registrationCredentials) {
	invalid := func() { writeError(w, 400, "verification_invalid", "incorrect or expired verification code") }
	if len(c.SignupChallenge) != 32 || c.Password != "" || c.SetupToken != "" {
		invalid()
		return
	}
	if !s.signupCodeLimiter.allow(c.SignupChallenge) {
		writeError(w, 429, "signup_attempts", "request a new verification code")
		return
	}
	u, err := s.auth.CompleteSignupCode(r.Context(), c.Email, c.SignupChallenge, c.SignupCode)
	switch {
	case errors.Is(err, auth.ErrVerificationInvalid), errors.Is(err, auth.ErrEmailTaken):
		invalid()
	case errors.Is(err, auth.ErrSignupClosed):
		writeError(w, 403, "signup_closed", err.Error())
	case errors.Is(err, auth.ErrMemberLimit):
		writeError(w, 403, "limit_members", err.Error())
	case err != nil:
		s.internal(w, err)
	default:
		if s.startSession(w, r, u, http.StatusCreated, false) {
			s.audit.Record(r.Context(), audit.LoginSucceeded(u.ID, u.Email, "register"))
		}
	}
}
