package httpapi

import (
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

const desktopFinish = meteorConnectionPath + "/desktop"

func startDesktop(e *env, f *meteorFakeIssuer) (string, string) {
	e.t.Helper()
	out := meteorDo(e, "POST", meteorConnectionPath+"/start", map[string]int{"desktopPort": 51920}, 200)
	target, err := url.Parse(out["url"].(string))
	if err != nil || target.Query().Get("redirect_uri") != meteorTestOrigin+meteorCallback || len(target.Query()) != 7 {
		e.t.Fatal("changed issuer registration")
	}
	state := target.Query().Get("state")
	if !strings.HasPrefix(state, meteorDesktopPrefix) || !meteorProof(state) {
		e.t.Fatal("invalid desktop state")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.challenge, f.code = target.Query().Get("code_challenge"), meteorRandom()
	return state, meteorCallback + "?state=" + state + "&code=" + f.code
}

func desktopReturn(e *env, path, state string, want int) string {
	e.t.Helper()
	client := *e.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := client.Get(e.srv.URL + path)
	if err != nil {
		e.t.Fatal("browser return failed")
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != want || res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Referrer-Policy") != "no-referrer" ||
		strings.Contains(string(b), state) || strings.Contains(string(b), "mtodo_") {
		e.t.Fatalf("unsafe browser return, status %d, want %d", res.StatusCode, want)
	}
	if want != 303 {
		if res.Header.Get("Location") != "" {
			e.t.Fatal("invalid request redirected")
		}
		return ""
	}
	target, err := res.Location()
	if err != nil || target.Scheme != "http" || target.Host != "127.0.0.1:51920" || target.User != nil ||
		target.Path != "/meteor/return" || target.Fragment != "" || target.Query().Get("state") != state || len(target.Query()) != 2 ||
		!meteorProof(target.Query().Get("receipt")) || strings.Contains(path, target.Query().Get("receipt")) {
		e.t.Fatal("unsafe loopback destination")
	}
	return target.Query().Get("receipt")
}

func TestMeteorDesktopClaimsOnlyFromOriginatingSession(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	browser, same, other := newClientFor(e), newClientFor(e), newClientFor(e)
	meteorDo(same, "POST", "/api/v1/auth/login", map[string]any{"email": "alice@example.org", "password": "correct horse battery"}, 200)
	other.register("other@example.org")
	state, path := startDesktop(e, f)
	res, body := browser.do("GET", path, nil, "Authorization", "Bearer "+e.token("full"))
	browser.mustStatus(res, 401, body)
	meteorFinish(e, meteorConnectionPath+"/continue?state="+state, "invalid")
	receipt := desktopReturn(browser, path, state, 303)
	desktopReturn(browser, path, state, 400)
	in := map[string]string{"state": state, "receipt": receipt}
	meteorDo(browser, "POST", desktopFinish, in, 401)
	meteorDo(same, "POST", desktopFinish, in, 409)
	meteorDo(other, "POST", desktopFinish, in, 409)
	meteorDo(e, "POST", desktopFinish, map[string]string{"state": state, "receipt": meteorRandom()}, 409)
	res, body = e.do("POST", desktopFinish, in, "Origin", "https://elsewhere.invalid")
	e.mustStatus(res, 403, body)
	if len(f.tokens) != 0 || meteorDo(e, "GET", meteorConnectionPath, nil, 200)["linked"] != false {
		t.Fatal("a staged response was redeemed")
	}
	if got := meteorDo(e, "POST", desktopFinish, in, 200); got["result"] != "connected" || len(got) != 1 {
		t.Fatal("missing status")
	}
	meteorDo(e, "POST", desktopFinish, in, 409)
	if len(f.tokens) != 1 || meteorDo(same, "GET", meteorConnectionPath, nil, 200)["model"] != "chosen-1" || meteorDo(other, "GET", meteorConnectionPath, nil, 200)["linked"] != false {
		t.Fatal("wrong selection or account")
	}
	// A different account in the default browser cannot take ownership.
	state, path = startDesktop(e, f)
	receipt = desktopReturn(other, path, state, 303)
	if meteorDo(e, "POST", desktopFinish, map[string]string{"state": state, "receipt": receipt}, 200)["result"] != "connected" || meteorDo(other, "GET", meteorConnectionPath, nil, 200)["linked"] != false {
		t.Fatal("browser session selected the recipient")
	}
}

func TestMeteorDesktopRejectsBadParametersAndExpiredResponses(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	browser := newClientFor(e)
	for _, port := range []any{-1, 0, 80, 32767, 65536, "51000", 1.5} {
		meteorDo(e, "POST", meteorConnectionPath+"/start", map[string]any{"desktopPort": port}, 400)
	}
	meteorDo(browser, "POST", meteorConnectionPath+"/start", map[string]int{"desktopPort": 51920}, 401)
	_, token := e.do("POST", "/api/v1/tokens", map[string]string{"name": "script", "scope": "admin"})
	for _, route := range []string{meteorConnectionPath + "/start", desktopFinish} {
		res, out := browser.do("POST", route, map[string]int{"desktopPort": 51920}, "Authorization", "Bearer "+token["secret"].(string))
		e.mustStatus(res, 403, out)
	}
	web := f.start(e)
	desktopReturn(browser, web, "no-session-state", 401)
	meteorFinish(e, web, "connected")
	state, path := startDesktop(e, f)
	for _, invalid := range []string{path + "&state=" + state, path + "&error=access_denied", path + "&code=" + meteorRandom(), path + "&redirect_uri=http://invalid.local", path + "&%zz", strings.Replace(path, f.code, "x", 1)} {
		desktopReturn(browser, invalid, state, 400)
	}
	receipt := desktopReturn(browser, path, state, 303)
	e.now.Advance(2 * time.Minute)
	meteorDo(e, "POST", desktopFinish, map[string]string{"state": state, "receipt": receipt}, 409)
	state, path = startDesktop(e, f)
	e.now.Advance(10 * time.Minute)
	desktopReturn(browser, path, state, 400)
	if len(f.tokens) != 1 || meteorDo(e, "GET", meteorConnectionPath, nil, 200)["model"] != "chosen-1" {
		t.Fatal("stale result changed an existing grant")
	}
}

func TestMeteorDesktopCancelAndSupersede(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	browser := newClientFor(e)
	meteorFinish(e, f.start(e), "connected")
	state, path := startDesktop(e, f)
	if meteorDo(e, "POST", desktopFinish, map[string]any{"state": state, "cancel": true}, 200)["result"] != "cancelled" {
		t.Fatal("local cancellation failed")
	}
	desktopReturn(browser, path, state, 400)
	state, _ = startDesktop(e, f)
	receipt := desktopReturn(browser, meteorCallback+"?error=access_denied&state="+state, state, 303)
	if meteorDo(e, "POST", desktopFinish, map[string]string{"state": state, "receipt": receipt}, 200)["result"] != "cancelled" {
		t.Fatal("provider denial was lost")
	}
	state, path = startDesktop(e, f)
	receipt = desktopReturn(browser, path, state, 303)
	meteorDo(e, "POST", desktopFinish, map[string]any{"state": state, "cancel": true, "receipt": receipt}, 409)
	web := f.start(e)
	meteorDo(e, "POST", desktopFinish, map[string]string{"state": state, "receipt": receipt}, 409)
	if len(f.tokens) != 1 || meteorDo(e, "GET", meteorConnectionPath, nil, 200)["model"] != "chosen-1" {
		t.Fatal("superseded or cancelled authorization changed previous grant")
	}
	meteorFinish(e, web, "connected")
}
