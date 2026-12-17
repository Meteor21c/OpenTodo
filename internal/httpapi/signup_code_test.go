package httpapi

import (
	"context"
	"regexp"
	"strings"
	"testing"

	"github.com/OpenTodoApp/opentodo/internal/mail"
	"github.com/OpenTodoApp/opentodo/internal/mail/smtptest"
	"github.com/OpenTodoApp/opentodo/internal/settings"
)

func signupFixture(t *testing.T) (*env, *smtptest.Server) {
	t.Helper()
	relay := smtptest.New(t, smtptest.Options{User: "todo", Pass: "hunter2"})
	e := newEnvWith(t, false, withBaseURL(testBaseURL), func(s *Server) {
		s.cfg.MeteorEmailSignup = true
		s.auth.SetCodeSignup(true)
		s.mail = mail.New(settings.New(s.sync.DB()), s.cfg.DataDir, mail.Options{Audit: s.audit, Log: s.log, SignupOnly: true, Transport: &mail.Transport{RootCAs: relay.RootCAs()}})
	})
	resp, out := e.do("POST", "/api/v1/auth/register", map[string]string{"email": "owner@example.com", "password": "correct horse battery"})
	e.mustStatus(resp, 201, out)
	return e, relay
}

var signupDigits = regexp.MustCompile("[0-9]{6}")

func TestMeteorEmailSignup(t *testing.T) {
	e, relay := signupFixture(t)
	const path = "/api/v1/auth/register"
	v := newClientAt(e, "10.4.3.2")
	ask := map[string]string{"email": "New@Example.com", "password": "a long enough password"}
	resp, out := v.do("GET", "/api/v1/auth/status", nil)
	v.mustStatus(resp, 200, out)
	if out["signupAllowed"] != false || out["passkeysAvailable"] != false {
		t.Fatal("unconfigured login modes")
	}
	resp, out = v.do("POST", path, ask, "Origin", testBaseURL)
	v.mustStatus(resp, 503, out)
	e.configureMail(relay)
	resp, out = v.do("GET", "/api/v1/auth/status", nil)
	v.mustStatus(resp, 200, out)
	if out["passkeysAvailable"] != false || out["emailCodeSignup"] != true || out["signupAllowed"] != true || out["outgoingEmail"].(map[string]any)["enabled"] != false {
		t.Fatal("wrong login modes")
	}
	resp, out = v.do("POST", "/api/v1/auth/passkey/options", nil, "Origin", testBaseURL)
	v.mustStatus(resp, 409, out)
	resp, out = v.do("POST", path, ask, "Origin", "https://unrelated.example")
	v.mustStatus(resp, 403, out)
	resp, out = v.do("POST", path, ask, "Origin", testBaseURL)
	v.mustStatus(resp, 202, out)
	challenge, _ := out["signupChallenge"].(string)
	if len(challenge) != 32 || len(out) != 2 || out["verificationRequired"] != true || hasCookie(resp, sessionCookie) || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("unsafe delivery response")
	}
	msgs := relay.Messages()
	if len(msgs) != 1 || !msgs[0].TLS || msgs[0].To[0] != "new@example.com" {
		t.Fatal("unexpected envelope")
	}
	body := mailBody(t, msgs[0])
	digits := signupDigits.FindString(body)
	if !strings.Contains(body, "10 分钟") || digits == "" || strings.Contains(body, challenge) || linkRe.MatchString(body) {
		t.Fatal("unsafe verification message")
	}
	var count int
	if err := e.db.QueryRow("SELECT count(*) FROM users").Scan(&count); err != nil || count != 1 {
		t.Fatal("premature account")
	}
	resp, out = v.do("POST", path, ask, "Origin", testBaseURL)
	v.mustStatus(resp, 429, out)
	if len(relay.Messages()) != 1 || resp.Header.Get("Retry-After") == "" {
		t.Fatal("missing cooldown")
	}
	confirm := map[string]string{"email": "new@example.com", "signupChallenge": challenge, "signupCode": digits}
	wrong := map[string]string{"email": "new@example.com", "signupChallenge": challenge, "signupCode": "abcdef"}
	resp, out = v.do("POST", path, wrong, "Origin", testBaseURL)
	v.mustStatus(resp, 400, out)
	// Registration proofs must never be accepted by the password sign-in endpoint.
	resp, out = v.do("POST", "/api/v1/auth/login", confirm, "Origin", testBaseURL)
	v.mustStatus(resp, 400, out)
	if hasCookie(resp, sessionCookie) {
		t.Fatal("login accepted registration proof")
	}
	resp, out = v.do("POST", path, confirm, "Origin", testBaseURL)
	v.mustStatus(resp, 201, out)
	member := out["user"].(map[string]any)
	if !hasCookie(resp, sessionCookie) || member["role"] != "member" {
		t.Fatal("member session missing")
	}
	if err := e.db.QueryRow("SELECT count(*) FROM users WHERE email_verified_at IS NOT NULL AND id=?", member["id"]).Scan(&count); err != nil || count != 1 {
		t.Fatal("email not verified")
	}
	resp, out = v.do("POST", path, confirm, "Origin", testBaseURL)
	v.mustStatus(resp, 400, out)
	resp, out = v.do("GET", "/api/v1/users", nil)
	v.mustStatus(resp, 403, out)
	resp, out = v.do("GET", "/api/v1/tasks", nil)
	v.mustStatus(resp, 200, out)
	if len(out["tasks"].([]any)) != 0 {
		t.Fatal("member got another user's tasks")
	}
	e.enableAssistant(nil)
	resp, out = v.do("GET", "/api/v1/settings/assistant", nil)
	v.mustStatus(resp, 200, out)
	if out["enabled"] != false {
		t.Fatal("operator assistant visible to a new member")
	}
	resp, out = v.do("POST", "/api/v1/me/assistant/test", nil, "Origin", testBaseURL)
	v.mustStatus(resp, 409, out)
	ctx := context.Background()
	owner, err := e.server.auth.UserByEmail(ctx, "owner@example.com")
	if err != nil || !e.server.assistantSettingsFor(ctx, owner.ID).Active() {
		t.Fatal("operator lost own assistant")
	}
	for _, uid := range []string{member["id"].(string), "no-such-account"} {
		set := e.server.assistantSettingsFor(ctx, uid)
		if set.Active() || !set.UsesMeteor() {
			t.Fatal("member or invalid account inherited the site key")
		}
		route, err := e.server.assistant.Store.Resolve(ctx, uid, set)
		if err == nil && route.HasKey() {
			t.Fatal("server billing route exposed")
		}
	}
}

func TestMeteorCodeLimitsAndDeliveryFailure(t *testing.T) {
	e, relay := signupFixture(t)
	e.configureMail(relay)
	const path = "/api/v1/auth/register"
	v := newClientAt(e, "10.4.3.3")
	ask := map[string]string{"email": "owner@example.com", "password": "a different password"}
	resp, out := v.do("POST", path, ask, "Origin", testBaseURL)
	v.mustStatus(resp, 202, out)
	if len(out) != 2 || out["verificationRequired"] != true || len(out["signupChallenge"].(string)) != 32 || len(relay.Messages()) != 1 || signupDigits.MatchString(mailBody(t, relay.Messages()[0])) {
		t.Fatal("existing address response")
	}
	ask["email"] = "member@example.com"
	resp, out = v.do("POST", path, ask, "Origin", testBaseURL)
	v.mustStatus(resp, 202, out)
	confirm := map[string]string{"email": ask["email"], "signupChallenge": out["signupChallenge"].(string), "signupCode": "abcdef"}
	for i := 0; i < 5; i++ {
		resp, out = v.do("POST", path, confirm, "Origin", testBaseURL)
		v.mustStatus(resp, 400, out)
	}
	confirm["signupCode"] = signupDigits.FindString(mailBody(t, relay.Messages()[1]))
	other := newClientAt(e, "10.4.3.4")
	resp, out = other.do("POST", path, confirm, "Origin", testBaseURL)
	other.mustStatus(resp, 429, out)
	if errCode(out) != "signup_attempts" {
		t.Fatal("guess limit not shared")
	}
	resp, out = e.do("PUT", "/api/v1/settings/smtp", map[string]any{"password": "wrong-local-fixture"})
	e.mustStatus(resp, 200, out)
	ask["email"] = "failed@example.com"
	resp, out = other.do("POST", path, ask, "Origin", testBaseURL)
	other.mustStatus(resp, 503, out)
	var count int
	if err := e.db.QueryRow("SELECT count(*) FROM signup_verifications WHERE email = ?", ask["email"]).Scan(&count); err != nil || count != 0 {
		t.Fatal("undelivered pending code retained")
	}
	if len(relay.Messages()) != 2 {
		t.Fatal("unexpected delivery")
	}
}
