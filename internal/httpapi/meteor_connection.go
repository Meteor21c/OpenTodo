package httpapi

import (
	"context"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/OpenTodoApp/opentodo/internal/assistant"
)

type meteorAttempt struct {
	session, state, verifier string
	until                    time.Time
	exchanged                bool
	desktop                  *meteorDesktopReturn
}

type meteorConnections struct {
	mu                sync.Mutex
	pending           map[string]*meteorAttempt // at most one attempt per account
	provider          *meteorIssuerClient
	vault             meteorVault
	limit, parseLimit *rateLimiter
}

func (s *Server) registerMeteorConnections(mux *routes) {
	m := &meteorConnections{pending: make(map[string]*meteorAttempt)}
	if s.demo == nil && s.set.Hosted == nil {
		issuer := strings.TrimSuffix(strings.TrimSpace(os.Getenv("OPENTODO_METEOR_OAUTH_ISSUER")), "/")
		m.provider = meteorRegistration(issuer, s.cfg.Origin())
		m.vault = newMeteorVault(s.cfg.DataDir, issuer, s.cfg.Origin()+meteorCallback)
	}
	if m.provider != nil {
		m.limit = s.limit("meteor.connection", 30, 10*time.Minute)
		m.parseLimit = s.limit("meteor.personal.parse", 60, time.Hour)
	}
	s.meteorLinks = m
	policy := signedIn.SessionOnly().DemoDenied()
	mux.handle("GET /api/meteor/connection", policy, s.handleMeteorConnection)
	mux.handle("POST /api/meteor/connection/start", policy, s.startMeteorLogin)
	mux.handle("GET /api/meteor/connection/continue", policy, s.continueMeteorLogin)
	// Browsers outside the app have no calendar session. Only a marked
	// desktop response can be staged there. All exchanges require a session.
	regular := s.authorizedHandler(policy, http.HandlerFunc(s.finishMeteorLogin))
	mux.handle("GET "+meteorCallback, public("one-use desktop OAuth return to loopback").DemoDenied(), s.meteorReturn(regular))
	mux.handle("POST /api/meteor/connection/desktop", policy, s.finishMeteorDesktop)
	mux.handle("POST /api/meteor/connection/disconnect", policy, s.disconnectMeteor)
	mux.handle("POST /api/meteor/connection/check", policy, s.checkMeteor)
}

// A grant that cannot be used never falls through to someone else's billing.
func (s *Server) personalMeteor(uid string) (g *meteorGrant, selected bool) {
	m := s.meteorLinks
	if m == nil || m.vault.grants == nil {
		return nil, false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	rec, err := m.vault.read(uid)
	if err != nil || rec.Retiring != nil && rec.Current == nil {
		return nil, true
	}
	g = rec.Current
	if g == nil {
		return nil, false
	}
	if m.provider == nil || g.Invalid || !s.now().Before(g.Expires) {
		return nil, true
	}
	return g, true
}

func (s *Server) assistantSettingsFor(ctx context.Context, uid string) assistant.Settings {
	set := s.assistantSettings(ctx)
	g, selected := s.personalMeteor(uid)
	if !selected {
		if s.cfg.MeteorEmailSignup {
			// Background routines have no request actor. Resolve the owner from
			// the target account, and fail closed on a lookup error.
			u, err := s.auth.UserByID(ctx, uid)
			if err != nil || u == nil || u.Role != "owner" {
				return set.WithMeteor(uid, "", "", "", nil)
			}
		}
		return set
	}
	if g == nil {
		return set.WithMeteor(uid, "", "", "", nil)
	}
	p := s.meteorLinks.provider
	return set.WithMeteor(uid, g.Model, g.Token, p.issuer+"/v1", s.meteorClient(uid, g))
}

// Notice rejection of a personal credential for either AI entry point. A
// concurrent replacement cannot be invalidated by the previous request.
type meteorTransport struct {
	http.RoundTripper
	reject func()
}

func (t meteorTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	res, err := t.RoundTripper.RoundTrip(r)
	if err == nil && res.StatusCode == http.StatusUnauthorized {
		t.reject()
	}
	return res, err
}
func (s *Server) meteorClient(uid string, g *meteorGrant) *http.Client {
	client := *s.meteorLinks.provider.http
	client.Transport = meteorTransport{client.Transport, func() { s.meteorLinks.reject(uid, g.ID) }}
	return &client
}
func (m *meteorConnections) reject(uid, id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if rec, err := m.vault.read(uid); err == nil && rec.Current != nil && rec.Current.ID == id {
		rec.Current.Invalid = true
		_ = m.vault.write(uid, rec)
	}
}

func (s *Server) handleMeteorConnection(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	m := s.meteorLinks
	uid := userFrom(r.Context()).ID
	out := map[string]any{"enabled": m.provider != nil, "linked": false}
	if m.provider != nil {
		out["preview"] = m.provider.preview
		out["desktopBrowser"] = true
		encrypted, err := s.keys().Enabled(r.Context(), uid)
		if err != nil {
			writeError(w, 500, "internal", "cannot read account state")
			return
		}
		out["encrypted"] = encrypted
		m.mu.Lock()
		rec, err := m.vault.read(uid)
		m.mu.Unlock()
		if err != nil {
			writeError(w, 500, "internal", "cannot read connection")
			return
		}
		out["revocationPending"] = rec.Retiring != nil
		if g := rec.Current; g != nil {
			out["linked"], out["group"], out["model"] = true, g.Group, g.Model
			out["connection"] = g.ID
			out["expiresAt"] = g.Expires.UTC().Format(time.RFC3339)
			expired := !s.now().Before(g.Expires)
			out["expired"] = g.Invalid || expired
			if g.Invalid && !expired {
				out["canRecheck"] = true
			}
			if g.Spending != nil && !g.Invalid && s.now().Before(g.Expires) {
				out["spending"] = g.Spending
			}
		}
	}
	writeJSON(w, 200, out)
}

func (s *Server) meteorAction(w http.ResponseWriter, r *http.Request, in any) bool {
	w.Header().Set("Cache-Control", "no-store")
	m := s.meteorLinks
	if m.provider == nil {
		writeError(w, 409, "assistant_disabled", "Meteor login is not enabled")
		return false
	}
	if err := readJSONLimit(r, in, 256); err != nil {
		badBody(w, err)
		return false
	}
	uid := userFrom(r.Context()).ID
	if !m.limit.allow(uid) {
		refuseLimited(w, m.limit, uid, "too many connection requests")
		return false
	}
	return true
}

func (s *Server) startMeteorLogin(w http.ResponseWriter, r *http.Request) {
	var in struct {
		DesktopPort *uint16 `json:"desktopPort"`
	}
	if !s.meteorAction(w, r, &in) {
		return
	}
	ctx := r.Context()
	uid := userFrom(ctx).ID
	if encrypted, err := s.keys().Enabled(ctx, uid); err != nil || encrypted {
		writeError(w, 409, "encryption_enabled", "use local capture")
		return
	}
	m, now := s.meteorLinks, s.now()
	a := &meteorAttempt{session: sessionFrom(ctx).TokenHash, state: meteorRandom(), verifier: meteorRandom(), until: now.Add(10 * time.Minute)}
	if in.DesktopPort != nil {
		if *in.DesktopPort < 32768 {
			writeError(w, 400, "invalid_input", "expected a desktop loopback port")
			return
		}
		a.desktop = &meteorDesktopReturn{port: *in.DesktopPort}
		a.state = meteorDesktopPrefix + a.state[len(meteorDesktopPrefix):]
	} else if strings.HasPrefix(a.state, meteorDesktopPrefix) {
		a.state = "w" + a.state[1:]
	}
	m.mu.Lock()
	for key, v := range m.pending {
		if !now.Before(v.until) {
			delete(m.pending, key)
		}
	}
	rec, err := m.vault.read(uid)
	if err != nil || rec.Retiring != nil || len(m.pending) >= 1024 {
		m.mu.Unlock()
		writeError(w, 409, "conflict", "check the connection and try again")
		return
	}
	m.pending[uid] = a
	m.mu.Unlock()
	writeJSON(w, 200, map[string]string{"url": m.provider.authorize(a)})
}

// Mobile shells keep the sign-in page, its challenge frames and the original
// cookies together only for a redirect from the configured calendar. Rebuild
// the destination from the existing attempt. Never accept a URL from a client.
func (s *Server) continueMeteorLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	ctx, m := r.Context(), s.meteorLinks
	target := "/settings/ai?meteor=invalid"
	m.mu.Lock()
	a := m.pending[userFrom(ctx).ID]
	// The state is unpadded base64url. An exact query also rules out
	// duplicate fields, malformed escapes and alternative destinations.
	if r.Method == http.MethodGet && m.provider != nil && a != nil && a.desktop == nil && !a.exchanged &&
		a.session == sessionFrom(ctx).TokenHash && s.now().Before(a.until) &&
		r.URL.RawQuery == "state="+a.state {
		target = m.provider.authorize(a)
	}
	m.mu.Unlock()
	http.Redirect(w, r, target, http.StatusSeeOther)
}

func (s *Server) finishMeteorLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	// Never reflect the supplied parameters or pass a code to the SPA.
	finish := func(result string) { http.Redirect(w, r, "/settings/ai?meteor="+result, http.StatusSeeOther) }
	ctx, m, q := r.Context(), s.meteorLinks, r.URL.Query()
	uid := userFrom(ctx).ID
	if r.Method != "GET" || m.provider == nil || len(q["state"]) != 1 || !meteorProof(q.Get("state")) {
		finish("invalid")
		return
	}
	m.mu.Lock()
	a := m.pending[uid]
	if a == nil || a.desktop != nil || a.exchanged || a.state != q.Get("state") || a.session != sessionFrom(ctx).TokenHash || !s.now().Before(a.until) {
		m.mu.Unlock()
		finish("invalid")
		return
	}
	a.exchanged = true
	m.mu.Unlock()
	code := q.Get("code")
	denied := len(q["error"]) == 1 && q.Get("error") == "access_denied"
	if len(q) != 2 || (!denied && (len(q["code"]) != 1 || !meteorProof(code))) {
		s.clearMeteorAttempt(uid, a)
		finish("invalid")
		return
	}
	finish(s.exchangeMeteorLogin(ctx, uid, a, code))
}

func (s *Server) clearMeteorAttempt(uid string, a *meteorAttempt) {
	m := s.meteorLinks
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pending[uid] == a {
		delete(m.pending, uid)
	}
}

// Both return paths first claim the attempt with its original session under
// the connection lock. Only an explicit provider denial yields an empty code.
func (s *Server) exchangeMeteorLogin(ctx context.Context, uid string, a *meteorAttempt, code string) string {
	defer s.clearMeteorAttempt(uid, a)
	if code == "" {
		return "cancelled"
	}
	if enc, err := s.keys().Enabled(ctx, uid); err != nil || enc {
		return "unavailable"
	}
	p := s.meteorLinks.provider
	g, err := p.exchange(ctx, a, code, s.now())
	if err != nil {
		return "unavailable"
	}
	if !s.installMeteor(ctx, uid, a, g) {
		p.revoke(context.WithoutCancel(ctx), g.Token)
		return "unavailable"
	}
	if !s.revokeRetired(ctx, uid) {
		return "pending"
	}
	return "connected"
}

// Never overwrite a newer login or undo a disconnect while a code was in
// flight. An unsuccessful exchange leaves the old account untouched.
func (s *Server) installMeteor(ctx context.Context, uid string, a *meteorAttempt, g *meteorGrant) bool {
	m := s.meteorLinks
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pending[uid] != a || !s.now().Before(a.until) {
		return false
	}
	rec, err := m.vault.read(uid)
	if err != nil || rec.Retiring != nil {
		return false
	}
	if enc, err := s.keys().Enabled(ctx, uid); err != nil || enc {
		return false
	}
	// A new payer must choose separately whether routines may use the model.
	if !s.clearMeteorConsent(ctx, uid) {
		return false
	}
	return m.vault.write(uid, meteorRecord{Current: g, Retiring: rec.Current}) == nil
}

func (s *Server) clearMeteorConsent(ctx context.Context, uid string) bool {
	consent, err := s.assistant.Store.Consent(ctx, uid)
	if err != nil {
		return false
	}
	return consent == nil || consent.Provider != assistant.Meteor || s.assistant.Store.SetConsent(ctx, uid, "", false) == nil
}

// Network I/O is always outside the lock. A second concurrent cleanup only
// removes the same revoked grant, never a newly connected account.
func (s *Server) revokeRetired(ctx context.Context, uid string) bool {
	m := s.meteorLinks
	m.mu.Lock()
	rec, err := m.vault.read(uid)
	m.mu.Unlock()
	if err != nil {
		return false
	}
	old := rec.Retiring
	if old == nil {
		return true
	}
	if s.now().Before(old.Expires) && !m.provider.revoke(context.WithoutCancel(ctx), old.Token) {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	rec, err = m.vault.read(uid)
	if err != nil {
		return false
	}
	if rec.Retiring == nil || rec.Retiring.ID != old.ID {
		return true
	}
	rec.Retiring = nil
	return m.vault.write(uid, rec) == nil
}

func (s *Server) disconnectMeteor(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Connection string `json:"connection"`
	}
	if !s.meteorAction(w, r, &in) {
		return
	}
	ctx, m := r.Context(), s.meteorLinks
	uid := userFrom(ctx).ID
	m.mu.Lock()
	rec, err := m.vault.read(uid)
	// Never let a stale confirmation dialog revoke a different account.
	if err == nil && (rec.Current == nil || rec.Current.ID != in.Connection) {
		m.mu.Unlock()
		writeError(w, 409, "provider_changed", "check your AI connection")
		return
	}
	if err == nil && rec.Current != nil {
		delete(m.pending, uid)
		if rec.Retiring != nil || !s.clearMeteorConsent(ctx, uid) {
			err = errMeteorGrant
		} else {
			err = m.vault.write(uid, meteorRecord{Retiring: rec.Current})
		}
	}
	m.mu.Unlock()
	if err != nil {
		writeError(w, 409, "conflict", "check the connection and try again")
		return
	}
	s.revokeRetired(ctx, uid)
	s.handleMeteorConnection(w, r)
}

func (s *Server) checkMeteor(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Connection string `json:"connection"`
	}
	if !s.meteorAction(w, r, &in) {
		return
	}
	ctx, m := r.Context(), s.meteorLinks
	uid := userFrom(ctx).ID
	if !s.revokeRetired(ctx, uid) {
		writeError(w, 502, "upstream_failed", "retry revocation")
		return
	}
	// The user can explicitly verify a suspended, unexpired selection.
	// Normal model calls still require personalMeteor and cannot do this.
	m.mu.Lock()
	rec, err := m.vault.read(uid)
	m.mu.Unlock()
	if err != nil {
		writeError(w, 500, "internal", "cannot read connection")
		return
	}
	g := rec.Current
	if in.Connection != "" && (g == nil || in.Connection != g.ID) {
		writeError(w, 409, "provider_changed", "check your AI connection")
		return
	}
	if g != nil && s.now().Before(g.Expires) {
		status, spending := m.provider.check(ctx, g, s.now())
		switch status {
		case http.StatusUnauthorized:
			m.reject(uid, g.ID)
		case http.StatusOK:
			if err := m.applyCheck(uid, g, spending, s.now()); err != nil {
				writeError(w, 409, "provider_changed", "check your AI connection")
				return
			}
		default:
			writeError(w, 502, "upstream_failed", "could not reach Meteor")
			return
		}
	}
	s.handleMeteorConnection(w, r)
}

// Forget deleted accounts synchronously. No credential is retained for a
// deleted user if the remote service is temporarily unable to revoke it.
func (s *Server) removeMeteorAccount(ctx context.Context, uid string) {
	m := s.meteorLinks
	if m == nil || m.vault.grants == nil {
		return
	}
	m.mu.Lock()
	delete(m.pending, uid)
	rec, err := m.vault.read(uid)
	if err != nil || rec.Current != nil || rec.Retiring != nil {
		if m.vault.grants.Delete(uid) != nil {
			s.log.Error("failed to remove calendar authorization for deleted account")
		}
	}
	m.mu.Unlock()
	if m.provider == nil || err != nil {
		return
	}
	for _, g := range []*meteorGrant{rec.Current, rec.Retiring} {
		if g != nil && s.now().Before(g.Expires) {
			s.background.Go(func() {
				if !m.provider.revoke(context.WithoutCancel(ctx), g.Token) {
					s.log.Warn("remote calendar revocation unavailable after account deletion")
				}
			})
		}
	}
}
