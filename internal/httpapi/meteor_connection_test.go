package httpapi

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/OpenTodoApp/opentodo/internal/assistant"
)

const meteorConnectionPath = "/api/meteor/connection"
const meteorTestOrigin = "http://127.0.0.1:47211"

type meteorFakeIssuer struct {
	mu                          sync.Mutex
	challenge, code             string
	tokens                      []string
	chat, stream                int
	reject, down, revokeFailure bool
	limits                      any
	checks                      int
}

func (f *meteorFakeIssuer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	switch r.URL.Path {
	case "/api/v1/todo/oauth/token":
		sum := sha256.Sum256([]byte(r.PostFormValue("code_verifier")))
		if f.down || r.PostFormValue("client_id") != meteorClientID || r.PostFormValue("grant_type") != "authorization_code" || r.PostFormValue("redirect_uri") != meteorTestOrigin+meteorCallback || r.PostFormValue("code") != f.code || f.challenge != base64.RawURLEncoding.EncodeToString(sum[:]) {
			w.WriteHeader(400)
			return
		}
		token := "mtodo_" + meteorRandom()
		f.tokens = append(f.tokens, token)
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": token, "token_type": "Bearer", "scope": meteorScope, "model": fmt.Sprintf("chosen-%d", len(f.tokens)), "group_id": 7, "group": "私人分组", "expires_in": 7776000, "limits": f.limits})
	case "/api/v1/todo/oauth/revoke":
		if f.revokeFailure {
			w.WriteHeader(503)
			return
		}
		for i, v := range f.tokens {
			if r.PostFormValue("token") == v {
				f.tokens[i] = ""
			}
		}
	case "/api/v1/todo/oauth/status", "/v1/chat/completions":
		var model string
		for i, v := range f.tokens {
			if v != "" && r.Header.Get("Authorization") == "Bearer "+v {
				model = fmt.Sprintf("chosen-%d", i+1)
			}
		}
		if f.down {
			w.WriteHeader(503)
			return
		}
		if model == "" || f.reject {
			w.WriteHeader(401)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/status") {
			f.checks++
			_ = json.NewEncoder(w).Encode(map[string]any{"group_id": 7, "model": model, "limits": f.limits})
			return
		}
		data, _ := io.ReadAll(r.Body)
		var in struct {
			Model  string
			Stream bool
		}
		if json.Unmarshal(data, &in) != nil || in.Model != model || strings.Contains(string(data), "mtodo_") || strings.Contains(string(data), `"connection"`) {
			w.WriteHeader(400)
			return
		}
		if in.Stream {
			f.stream++
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "data: "+`{"choices":[{"delta":{"content":"Brief ready"},"finish_reason":"stop"}]}`+"\n\ndata: [DONE]\n\n")
			return
		}
		f.chat++
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": `{"tasks":[{"title":"示例事项","due":"2026-12-20T14:00"}]}`}}}})
	default:
		w.WriteHeader(404)
	}
}

func meteorConnectedEnv(t *testing.T) (*env, *meteorFakeIssuer) {
	t.Helper()
	f := &meteorFakeIssuer{}
	issuer := httptest.NewServer(f)
	t.Cleanup(issuer.Close)
	t.Setenv("OPENTODO_METEOR_OAUTH_ISSUER", issuer.URL)
	t.Setenv("OPENTODO_METEOR_BASE_URL", "")
	base, _ := url.Parse(meteorTestOrigin)
	e := newEnvWith(t, true, func(s *Server) { s.cfg.BaseURL = base })
	e.register("alice@example.org")
	e.now.Freeze(time.Now())
	return e, f
}

func meteorDo(e *env, method, path string, body any, status int) map[string]any {
	e.t.Helper()
	resp, out := e.do(method, path, body)
	e.mustStatus(resp, status, out)
	raw, _ := json.Marshal(out)
	if strings.Contains(string(raw), "mtodo_") || strings.Contains(string(raw), "code_verifier") {
		e.t.Fatal("credential in browser response")
	}
	return out
}

func (f *meteorFakeIssuer) start(e *env) string {
	e.t.Helper()
	out := meteorDo(e, "POST", meteorConnectionPath+"/start", map[string]any{}, 200)
	a, err := url.Parse(out["url"].(string))
	if err != nil {
		e.t.Fatal(err)
	}
	q := a.Query()
	if a.Path != "/oauth/todo/authorize" || q.Get("redirect_uri") != meteorTestOrigin+meteorCallback || q.Get("client_id") != meteorClientID || q.Get("scope") != meteorScope || q.Get("code_challenge_method") != "S256" || !meteorProof(q.Get("state")) || !meteorProof(q.Get("code_challenge")) {
		e.t.Fatal("bad authorization request")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.challenge = q.Get("code_challenge")
	f.code = meteorRandom()
	return meteorCallback + "?state=" + q.Get("state") + "&code=" + f.code
}

func meteorFinish(e *env, path, want string) {
	e.t.Helper()
	client := *e.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := client.Get(e.srv.URL + path)
	if err != nil {
		e.t.Fatal("callback failed")
	}
	defer res.Body.Close()
	if res.StatusCode != 303 || res.Header.Get("Location") != "/settings/ai?meteor="+want || res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Referrer-Policy") != "no-referrer" {
		e.t.Fatalf("callback status %d result %q, want %q", res.StatusCode, res.Header.Get("Location"), want)
	}
}

func TestMeteorMobileContinuation(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	same := newClientFor(e)
	meteorDo(same, "POST", "/api/v1/auth/login", map[string]any{"email": "alice@example.org", "password": "correct horse battery"}, 200)
	const route = meteorConnectionPath + "/continue?state="
	meteorFinish(e, route+meteorRandom(), "invalid")
	first := meteorDo(e, "POST", meteorConnectionPath+"/start", map[string]any{}, 200)["url"].(string)
	initial, _ := url.Parse(first)
	superseded := route + initial.Query().Get("state")
	callback := f.start(e)
	u, _ := url.Parse(callback)
	state := u.Query().Get("state")
	path := route + state
	meteorFinish(same, path, "invalid")
	for _, bad := range []string{superseded, route, path + "&state=" + state, path + "&url=https://elsewhere.example", path + "&%zz"} {
		meteorFinish(e, bad, "invalid")
	}
	client := *e.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := client.Get(e.srv.URL + path)
	if err != nil {
		t.Fatal("mobile navigation failed")
	}
	defer res.Body.Close()
	target, err := res.Location()
	if err != nil || res.StatusCode != http.StatusSeeOther || target.Scheme != initial.Scheme || target.Host != initial.Host || target.Path != initial.Path ||
		target.Query().Get("state") != state || target.Query().Get("code_challenge") != f.challenge ||
		target.Query().Get("redirect_uri") != meteorTestOrigin+meteorCallback || len(target.Query()) != 7 ||
		res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Referrer-Policy") != "no-referrer" || len(f.tokens) != 0 {
		t.Fatal("unexpected mobile redirect")
	}
	meteorFinish(e, callback, "connected")
	meteorFinish(e, path, "invalid")
	expiring, _ := url.Parse(f.start(e))
	e.now.Freeze(e.now.Now().Add(10 * time.Minute))
	meteorFinish(e, route+expiring.Query().Get("state"), "invalid")
	if len(f.tokens) != 1 {
		t.Fatal("a continuation exchanged a code")
	}
}

func TestMeteorConnectionUserAndSession(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	peer := newClientFor(e)
	peer.register("peer@example.org")
	same := newClientFor(e)
	meteorDo(same, "POST", "/api/v1/auth/login", map[string]any{"email": "alice@example.org", "password": "correct horse battery"}, 200)
	path := f.start(e)
	meteorFinish(peer, path, "invalid")
	meteorFinish(same, path, "invalid")
	meteorFinish(e, path, "connected")
	meteorFinish(e, path, "invalid")
	if len(f.tokens) != 1 {
		t.Fatal("code redeemed more than once")
	}
	if meteorDo(peer, "GET", meteorConnectionPath, nil, 200)["linked"] != false {
		t.Fatal("leaked selection")
	}
	if s := meteorDo(same, "GET", meteorConnectionPath, nil, 200); s["model"] != "chosen-1" || s["group"] != "私人分组" || s["preview"] != true {
		t.Fatal("selection not visible")
	}
	uid := e.userID()
	vault := e.server.meteorLinks.vault
	for _, name := range []string{vault.grants.Path(), vault.wrapping.Path()} {
		stat, err := os.Stat(name)
		if err != nil || stat.Mode().Perm() != 0600 {
			t.Fatal("secret permissions")
		}
		b, _ := os.ReadFile(name)
		if strings.Contains(string(b), "mtodo_") || strings.Contains(string(b), "私人分组") || strings.Contains(string(b), "chosen-1") {
			t.Fatal("grant stored as plaintext")
		}
	}
	saved, err := vault.grants.Get(uid)
	if err != nil || saved == "" {
		t.Fatal("missing sealed record")
	}
	if err = vault.grants.Set(peer.userID(), saved); err != nil {
		t.Fatal(err)
	}
	meteorDo(peer, "GET", meteorConnectionPath, nil, 500)
	if g, selected := e.server.personalMeteor(peer.userID()); !selected || g != nil {
		t.Fatal("accepted copied grant")
	}
	copy := vault
	copy.binding += "other-origin"
	if _, err := copy.read(uid); err == nil {
		t.Fatal("accepted grant for another issuer")
	}
}

func TestMeteorConnectionCaptureAndAssistant(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	member := newClientFor(e)
	member.register("member@example.org")
	meteorFinish(member, f.start(member), "connected")
	status := meteorDo(member, "GET", "/api/meteor/status", nil, 200)
	if status["available"] != true || status["connection"] == nil {
		t.Fatal("personal capture not available")
	}
	if meteorDo(e, "GET", "/api/meteor/status", nil, 200)["available"] != false {
		t.Fatal("another user's provider became available")
	}
	in := map[string]any{"consent": true, "text": "明天下午开会"}
	meteorDo(member, "POST", meteorPath, in, 409)
	in["connection"] = status["connection"]
	before := countOps(t, e)
	meteorDo(member, "POST", meteorPath, in, 200)
	if f.chat != 1 || before != countOps(t, e) {
		t.Fatal("capture did not stay a draft")
	}
	me := meteorDo(member, "GET", "/api/v1/me/assistant", nil, 200)
	if me["provider"] != "meteor" || me["consented"] != false || me["own_key_in_use"] != true || me["model"] != "chosen-1" || me["available"] != true {
		t.Fatalf("wrong assistant route %v", me)
	}
	if code, _, _ := member.turn(ask("Brief")); code != 403 {
		t.Fatal("assistant consent bypass")
	}
	member.consentAssistant("meteor")
	code, _, events := member.turn(ask("Brief"))
	if code != 200 || len(named(events, "text")) == 0 || f.stream != 1 {
		t.Fatalf("assistant failed %d %v", code, events)
	}
	set := e.server.assistantSettingsFor(t.Context(), member.userID())
	if _, err := e.server.assistant.Store.Resolve(t.Context(), e.userID(), set); err == nil {
		t.Fatal("cross-user route")
	}
	if ok, consent, err := e.server.assistant.RoutineReady(t.Context(), member.userID(), set); err != nil || !ok || consent {
		t.Fatal("routine consent leaked")
	}
	meteorDo(member, "PUT", "/api/v1/me/assistant", map[string]any{"provider": assistant.Meteor, "consent": true, "routines": true}, 200)
	if _, err := e.server.assistant.Routine(t.Context(), set, assistant.RoutineCall{UserID: member.userID(), Instruction: "Brief", Answer: "text", MaxTokens: 100}); err != nil || f.stream != 2 {
		t.Fatalf("routine route: %v", err)
	}
	if e.server.assistantSettings(t.Context()).Active() {
		t.Fatal("operator settings mutated")
	}
	meteorFinish(member, f.start(member), "connected")
	meteorDo(member, "POST", meteorPath, in, 409)
	if f.tokens[0] != "" || f.chat != 1 {
		t.Fatal("old selection still in use")
	}
	if meteorDo(member, "GET", "/api/v1/me/assistant", nil, 200)["routines_consented"] != false {
		t.Fatal("routine consent survived account change")
	}
}

func TestMeteorConnectionCancelExpireRetry(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	meteorFinish(e, f.start(e), "connected")
	cancelled := strings.Split(f.start(e), "&code=")[0] + "&error=access_denied"
	meteorFinish(e, cancelled, "cancelled")
	stale := f.start(e)
	e.now.Advance(11 * time.Minute)
	meteorFinish(e, stale, "invalid")
	f.down = true
	meteorFinish(e, f.start(e), "unavailable")
	if len(f.tokens) != 1 || meteorDo(e, "GET", meteorConnectionPath, nil, 200)["model"] != "chosen-1" {
		t.Fatal("lost prior connection")
	}
	f.down = false
	f.revokeFailure = true
	meteorFinish(e, f.start(e), "pending")
	if meteorDo(e, "GET", meteorConnectionPath, nil, 200)["revocationPending"] != true {
		t.Fatal("missing retry state")
	}
	f.revokeFailure = false
	meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 200)
	f.reject = true
	meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 200)
	if meteorDo(e, "GET", meteorConnectionPath, nil, 200)["expired"] != true {
		t.Fatal("failed to mark invalid grant")
	}
	if meteorDo(e, "GET", "/api/meteor/status", nil, 200)["available"] != false {
		t.Fatal("invalid grant still available")
	}
	path := f.start(e)
	f.revokeFailure = true
	link := meteorDo(e, "GET", meteorConnectionPath, nil, 200)
	result := meteorDo(e, "POST", meteorConnectionPath+"/disconnect", map[string]any{"connection": link["connection"]}, 200)
	if result["linked"] != false || result["revocationPending"] != true {
		t.Fatal("offline revocation did not disable access")
	}
	meteorFinish(e, path, "invalid")
	f.revokeFailure = false
	meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 200)
	if f.tokens[0] != "" || f.tokens[1] != "" {
		t.Fatal("grants left active")
	}
}

func TestMeteorConnectionGates(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	resp, out := e.do("POST", meteorConnectionPath+"/start", map[string]any{}, "Origin", "https://outside.example")
	e.mustStatus(resp, 403, out)
	resp, out = e.do("POST", meteorConnectionPath+"/start", map[string]any{}, "Authorization", "Bearer "+e.token("full"))
	e.mustStatus(resp, 403, out)
	meteorDo(e, "POST", meteorConnectionPath+"/start", map[string]any{"redirect_uri": "https://outside.example"}, 400)
	path := f.start(e)
	meteorDo(e, "PUT", "/api/v1/encryption/keys", keyRecord(1, 1), 201)
	meteorFinish(e, path, "unavailable")
	meteorDo(e, "POST", meteorConnectionPath+"/start", map[string]any{}, 409)
	if len(f.tokens) != 0 {
		t.Fatal("encrypted request reached issuer")
	}
	for _, pair := range [][2]string{{meteorIssuer, "http://site"}, {meteorIssuer, meteorTestOrigin}, {"https://other.example", "https://site"}, {"http://127.0.0.1:8282", "https://site"}, {"http://localhost:1234", meteorTestOrigin}, {"http://127.0.0.1:0", meteorTestOrigin}, {meteorTestOrigin, meteorTestOrigin}} {
		if meteorRegistration(pair[0], pair[1]) != nil {
			t.Fatal("unsafe registration")
		}
	}
	if p := meteorRegistration(meteorIssuer, "https://todo.example.org"); p == nil || p.preview {
		t.Fatal("production registration")
	}
}

func TestMeteorConnectionSurvivesRestartAndStaleDisconnect(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	meteorFinish(e, f.start(e), "connected")
	uid := e.userID()
	m := e.server.meteorLinks
	reopened := newMeteorVault(e.server.cfg.DataDir, m.provider.issuer, m.provider.redirect)
	rec, err := reopened.read(uid)
	if err != nil || rec.Current == nil || rec.Current.Model != "chosen-1" {
		t.Fatal("could not reopen personal connection")
	}
	old := meteorDo(e, "GET", meteorConnectionPath, nil, 200)["connection"]
	meteorFinish(e, f.start(e), "connected")
	for _, stale := range []any{old, ""} {
		meteorDo(e, "POST", meteorConnectionPath+"/disconnect", map[string]any{"connection": stale}, 409)
	}
	f.down = true
	meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 502)
	f.down = false
	link := meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 200)
	if link["model"] != "chosen-2" || link["expired"] != false || link["connection"] == old {
		t.Fatal("stale action or transient failure replaced the active selection")
	}
	f.reject = true
	meteorDo(e, "POST", meteorPath, map[string]any{"consent": true, "text": "下午开会", "connection": link["connection"]}, 502)
	if meteorDo(e, "GET", meteorConnectionPath, nil, 200)["expired"] != true {
		t.Fatal("rejected personal token still usable")
	}
}

func TestMeteorConnectionRemovedWithAccount(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	member := newClientFor(e)
	member.register("member@example.org")
	uid := member.userID()
	meteorFinish(member, f.start(member), "connected")
	e.expect("DELETE", "/api/v1/users/"+uid, map[string]any{"confirmEmail": "member@example.org"}, 204, "")
	m := e.server.meteorLinks
	if data, err := m.vault.grants.Get(uid); err != nil || data != "" {
		t.Fatal("retained grant for deleted account")
	}
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		f.mu.Lock()
		done := f.tokens[0] == ""
		f.mu.Unlock()
		if done {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("remote grant still active")
}

func TestMeteorCaptureRequiresPersonalGrantWhenLoginEnabled(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	// Even an owner with the old operator provider still configured needs
	// their own selection on a personal-login deployment.
	p := e.server.meteor
	p.limit = newRateLimiter(60, time.Hour)
	client := &outbound{}
	p.client = &http.Client{Transport: client}
	if status := meteorDo(e, "GET", "/api/meteor/status", nil, 200); status["available"] != false || status["standalone"] != nil {
		t.Fatal("unlinked owner was offered the standalone provider")
	}
	meteorDo(e, "POST", meteorPath, map[string]any{"text": "周会", "consent": true}, 409)
	if client.n.Load() != 0 || f.chat != 0 || f.checks != 0 {
		t.Fatal("unlinked owner made an outbound request")
	}
}

func TestMeteorCaptureRecoversOnlyOnExplicitCheck(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	meteorFinish(e, f.start(e), "connected")
	uid, m := e.userID(), e.server.meteorLinks
	original, _ := e.server.personalMeteor(uid)
	in := map[string]any{"text": "周三图书馆还书", "consent": true, "connection": original.ID}
	f.reject = true
	out := meteorDo(e, "POST", meteorPath, in, 502)
	if !strings.Contains(fmt.Sprint(out), "connection_rejected") {
		t.Fatal("missing safe authorization warning")
	}
	status := meteorDo(e, "GET", "/api/meteor/status", nil, 200)
	if status["available"] != false || status["reason"] != "check" || status["connection"] != nil {
		t.Fatal("missing suspension status")
	}
	suspended := meteorDo(e, "GET", meteorConnectionPath, nil, 200)
	if suspended["canRecheck"] != true || suspended["expired"] != true {
		t.Fatal("missing recovery option")
	}
	meteorDo(e, "POST", meteorPath, in, 409)
	if f.chat != 0 || f.checks != 0 {
		t.Fatal("an automatic retry processed the draft")
	}
	if m.applyCheck(uid, original, nil, e.server.now()) == nil {
		t.Fatal("an older successful check cancelled a later rejection")
	}
	check := func(id string, code int) map[string]any {
		return meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{"connection": id}, code)
	}
	check("different", 409)
	if check(original.ID, 200)["expired"] != true {
		t.Fatal("a rejected grant became usable")
	}
	f.reject = false
	f.down = true
	check(original.ID, 502)
	if g, _ := e.server.personalMeteor(uid); g != nil {
		t.Fatal("network failure enabled the grant")
	}
	f.down = false
	recovered := check(original.ID, 200)
	g, _ := e.server.personalMeteor(uid)
	if g == nil || g.ID == original.ID || g.Token != original.Token || !g.Expires.Equal(original.Expires) || g.Model != original.Model || g.GroupID != original.GroupID || recovered["expired"] != false || recovered["canRecheck"] != nil || f.checks != 1 || f.chat != 0 || f.stream != 0 {
		t.Fatal("the check did not recover only the original selection")
	}
	m.reject(uid, original.ID)
	meteorDo(e, "POST", meteorPath, in, 409)
	in["connection"] = g.ID
	meteorDo(e, "POST", meteorPath, in, 200)
	if f.chat != 1 || f.checks != 1 {
		t.Fatal("expected a single explicit model call")
	}
	m.reject(uid, g.ID)
	rec, err := m.vault.read(uid)
	if err != nil {
		t.Fatal(err)
	}
	rec.Current.Expires = e.server.now()
	if err := m.vault.write(uid, rec); err != nil {
		t.Fatal(err)
	}
	if expired := check(g.ID, 200); expired["expired"] != true || expired["canRecheck"] != nil || f.checks != 1 {
		t.Fatal("recovered an expired grant")
	}
}

func TestMeteorCheckCannotReviveReplacedOrDisconnectedGrant(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	uid, m := e.userID(), e.server.meteorLinks
	meteorFinish(e, f.start(e), "connected")
	old, _ := e.server.personalMeteor(uid)
	m.reject(uid, old.ID)
	stale, err := m.vault.read(uid)
	if err != nil || !stale.Current.Invalid {
		t.Fatal("grant was not suspended")
	}
	meteorFinish(e, f.start(e), "connected")
	current, _ := e.server.personalMeteor(uid)
	if m.applyCheck(uid, stale.Current, nil, e.server.now()) == nil {
		t.Fatal("restored replaced grant")
	}
	meteorDo(e, "POST", meteorConnectionPath+"/disconnect", map[string]any{"connection": current.ID}, 200)
	if m.applyCheck(uid, current, nil, e.server.now()) == nil {
		t.Fatal("restored disconnected grant")
	}
	if g, selected := e.server.personalMeteor(uid); g != nil || selected {
		t.Fatal("disconnected grant restored")
	}
}
