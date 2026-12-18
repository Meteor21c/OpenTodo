package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const meteorPath = "/api/meteor/parse"

func meteorEnv(t *testing.T) *env {
	t.Helper()
	t.Setenv("OPENTODO_METEOR_BASE_URL", "https://provider.example/v1/")
	t.Setenv("OPENTODO_METEOR_MODEL", "capture-test")
	t.Setenv("OPENTODO_METEOR_API_KEY", "test-secret-only")
	t.Setenv("OPENTODO_METEOR_API_KEY_FILE", "")
	e := newEnv(t, true)
	e.register("owner@example.com")
	if e.server.meteor.limit == nil {
		t.Fatal("valid configuration disabled")
	}
	return e
}

func TestMeteorStatusIsReadOnly(t *testing.T) {
	e := meteorEnv(t)
	client := &outbound{}
	e.server.meteor.client = &http.Client{Transport: client}
	const path = "/api/meteor/status"
	status := func(want bool) {
		t.Helper()
		resp, out := e.do("GET", path, nil)
		e.mustStatus(resp, 200, out)
		if out["available"] != want || (out["standalone"] == true) != want || out["connection"] != nil || client.n.Load() != 0 {
			t.Fatal("status must expose only local availability and never contact the provider")
		}
	}
	status(true)
	other := newClientFor(e)
	other.register("member@example.com")
	resp, out := other.do("GET", path, nil)
	other.mustStatus(resp, 403, out)
	resp, out = e.do("PUT", "/api/v1/encryption/keys", keyRecord(1, 1))
	e.mustStatus(resp, 201, out)
	status(false)
}

func TestMeteorAccess(t *testing.T) {
	e := meteorEnv(t)
	client := &outbound{}
	e.server.meteor.client = &http.Client{Transport: client}
	in := map[string]any{"text": "明天下午三点开会", "consent": true}
	refuse := func(c *env, body any, code int, headers ...string) {
		t.Helper()
		resp, out := c.do("POST", meteorPath, body, headers...)
		c.mustStatus(resp, code, out)
		if client.n.Load() != 0 {
			t.Fatal("invalid input reached provider")
		}
	}
	other := newClientFor(e)
	refuse(other, in, 401)
	other.register("another@example.com")
	refuse(other, in, 403)
	refuse(e, in, 403, "Origin", "https://evil.example")
	refuse(e, in, 403, "Authorization", "Bearer "+e.token("full"))
	refuse(e, map[string]any{"text": "private"}, 403)
	refuse(e, map[string]any{"consent": true, "text": strings.Repeat("字", 2001)}, 400)
	refuse(e, map[string]any{"consent": true, "text": "x", "model": "override"}, 400)
	refuse(e, map[string]any{"consent": true, "text": "x", "defaultMinutes": -3}, 400)
	refuse(e, map[string]any{"consent": true, "text": "x", "zone": "Local"}, 400)
	refuse(e, map[string]any{"consent": true, "text": "x", "zone": "Invalid/Zone"}, 400)
	refuse(e, map[string]any{"consent": true, "text": "x", "selectedDay": "2026-02-30"}, 400)
	refuse(e, map[string]any{"consent": true, "text": "x", "assigneeId": "another"}, 400)
	refuse(e, map[string]any{"consent": true, "text": strings.Repeat("x", 30000)}, 413)
	e.server.meteor.busy <- struct{}{}
	refuse(e, in, 503)
	<-e.server.meteor.busy
	resp, out := e.do("PUT", "/api/v1/encryption/keys", keyRecord(1, 1))
	e.mustStatus(resp, 201, out)
	refuse(e, in, 409)
}

func TestMeteorConfig(t *testing.T) {
	t.Setenv("OPENTODO_METEOR_API_KEY", "secret")
	t.Setenv("OPENTODO_METEOR_MODEL", "model")
	t.Setenv("OPENTODO_METEOR_API_KEY_FILE", "")
	p := &meteorParser{}
	for _, base := range []string{"", "http://example.org", "https://user:pass@example.org", "https://example.org?api_key=abc", "https://example.org/#abc"} {
		t.Setenv("OPENTODO_METEOR_BASE_URL", base)
		if p.configure() {
			t.Fatalf("allowed %q", base)
		}
	}
	t.Setenv("OPENTODO_METEOR_BASE_URL", "https://provider.example/v1/")
	name := filepath.Join(t.TempDir(), "secret")
	t.Setenv("OPENTODO_METEOR_API_KEY_FILE", name)
	if p.configure() {
		t.Fatal("missing mounted file must not fall back to env")
	}
	if err := os.WriteFile(name, []byte("mock-mounted-key\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if !p.configure() || p.key != "mock-mounted-key" || p.endpoint != "https://provider.example/v1/chat/completions" {
		t.Fatal("mounted file or URL not applied")
	}
	t.Setenv("OPENTODO_METEOR_MODEL", "")
	e := ownerEnv(t)
	resp, out := e.do("POST", meteorPath, map[string]any{"text": "明天开会", "consent": true})
	e.mustStatus(resp, 409, out)
}

func TestMeteorDrafts(t *testing.T) {
	e := meteorEnv(t)
	p := e.server.meteor
	var hits atomic.Int32
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		b, _ := io.ReadAll(r.Body)
		if n == 1 && (!strings.Contains(string(b), "America/Los_Angeles") || !strings.Contains(string(b), "2026-12-25")) {
			t.Error("missing reviewed time zone or date context")
		}
		if r.Method != "POST" || r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer test-secret-only" ||
			!strings.Contains(string(b), "capture-test") || strings.Contains(string(b), "owner@example.com") || strings.Contains(string(b), p.key) || strings.Contains(string(b), "私密") {
			t.Error("unexpected provider request")
		}
		data := `{"tasks":[{"title":"开会","due":"2026-12-17T15:00","deadline":"2026-12-18","project":"工作","notes":"准备资料","reminderMinutes":30,"urgent":true},{"title":"寄信","project":"unknown","urgent":true}]}`
		switch n {
		case 2:
			data = "\x60\x60\x60json\n" + data + "\n\x60\x60\x60"
		case 3:
			data = `{"tasks":[{"title":"bad","due":"2026-02-30"}]}`
		case 4:
			data = `{"tasks":[{"title":"bad","reminderMinutes":-1}]}`
		case 5:
			data = `{"tasks":[{"title":"test-secret-only"}]}`
		case 6:
			http.Error(w, p.key, http.StatusForbidden)
			return
		case 7:
			data = "unparseable"
		case 8:
			data = `{"tasks":[{"title":"bad","deadline":"2026-02-30"}]}`
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": data}}}})
	}))
	t.Cleanup(mock.Close)
	p.endpoint, p.client = mock.URL+"/v1/chat/completions", mock.Client()
	body := map[string]any{"text": "明天下午三点开会", "projects": []string{"工作"}, "autoClassify": true, "consent": true, "zone": "America/Los_Angeles", "selectedDay": "2026-12-25"}
	resp, out := e.do("POST", meteorPath, body)
	e.mustStatus(resp, 200, out)
	tasks := out["tasks"].([]any)
	if len(tasks) != 2 || tasks[0].(map[string]any)["deadline"] != "2026-12-18" || tasks[0].(map[string]any)["urgent"] != true || tasks[0].(map[string]any)["project"] != "工作" || tasks[1].(map[string]any)["urgent"] != false || tasks[1].(map[string]any)["project"] != "" {
		t.Fatalf("unvalidated drafts %v", out)
	}
	_, app, err := e.server.auth.CreateAppToken(context.Background(), userIDOf(t, e), "iPhone", e.server.now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	body["autoClassify"], body["projects"] = false, []string{"私密"}
	resp, out = e.do("POST", meteorPath, body, "Authorization", "Bearer "+app)
	e.mustStatus(resp, 200, out)
	if out["tasks"].([]any)[0].(map[string]any)["project"] != "" {
		t.Fatal("used categories while disabled")
	}
	for range 6 {
		resp, out = e.do("POST", meteorPath, body)
		e.mustStatus(resp, 502, out)
		if strings.Contains(fmt.Sprint(out), p.key) || strings.Contains(fmt.Sprint(out), "明天") {
			t.Fatal("provider errors must stay private")
		}
	}
	p.limit = newRateLimiter(1, time.Hour)
	resp, out = e.do("POST", meteorPath, body)
	e.mustStatus(resp, 200, out)
	resp, out = e.do("POST", meteorPath, body)
	e.mustStatus(resp, 429, out)
	if hits.Load() != 9 {
		t.Fatalf("provider calls = %d", hits.Load())
	}
}
