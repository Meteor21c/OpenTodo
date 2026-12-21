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
		data := `{"tasks":[{"title":"开会","due":"2026-12-17T15:00","deadline":"2026-12-18","project":"工作","targetProject":"论文","notes":"准备资料","reminderMinutes":30,"urgent":true},{"title":"寄信","project":"unknown","targetProject":"共享机密","waitGroup":"urgent_important","urgent":true}]}`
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
	body := map[string]any{"text": "明天下午三点开会", "projects": []string{"工作"}, "personalProjects": []string{"论文"}, "autoClassify": true, "consent": true, "zone": "America/Los_Angeles", "selectedDay": "2026-12-25"}
	resp, out := e.do("POST", meteorPath, body)
	e.mustStatus(resp, 200, out)
	tasks := out["tasks"].([]any)
	t0, t1 := tasks[0].(map[string]any), tasks[1].(map[string]any)
	if len(tasks) != 2 || t0["deadline"] != "2026-12-18" || t0["urgent"] != true || t0["project"] != "工作" || t0["targetProject"] != "论文" ||
		t1["urgent"] != false || t1["project"] != "" || t1["targetProject"] != nil || t1["waitGroup"] != "urgent_important" {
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

func TestMeteorCandidatesValidationAndSanitization(t *testing.T) {
	e := meteorEnv(t)
	p := e.server.meteor
	client := &outbound{}
	p.client = &http.Client{Transport: client}
	bad := func(cands any) {
		t.Helper()
		resp, out := e.do("POST", meteorPath, map[string]any{"text": "改到下周", "consent": true, "candidates": cands})
		e.mustStatus(resp, 400, out)
		if client.n.Load() != 0 {
			t.Fatal("invalid candidates reached provider")
		}
	}
	bad([]map[string]any{
		{"ref": "c1", "title": "a"}, {"ref": "c2", "title": "b"}, {"ref": "c3", "title": "c"},
		{"ref": "c4", "title": "d"}, {"ref": "c5", "title": "e"}, {"ref": "c6", "title": "f"},
	})
	bad([]map[string]any{{"ref": "bad-id", "title": "a"}})
	bad([]map[string]any{{"ref": "c1", "title": "a"}, {"ref": "c1", "title": "b"}})
	bad([]map[string]any{{"ref": "c1", "title": ""}})
	bad([]map[string]any{{"ref": "c1", "title": "a", "due": "2026-02-30"}})
	bad([]map[string]any{{"ref": "c1", "title": "a", "notes": strings.Repeat("字", 201)}})

	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var reqBody struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil || len(reqBody.Messages) < 2 {
			t.Errorf("invalid provider request body")
			return
		}
		userContent := reqBody.Messages[1].Content
		if !strings.Contains(userContent, `"ref":"c1"`) || !strings.Contains(userContent, `"readOnly":true`) {
			t.Errorf("candidates missing from provider user content: %s", userContent)
		}
		data := `{"tasks":[
			{"title":"答辩改期","due":"2026-12-28T14:00","relation":"update","candidateRef":"c1","reason":"同场答辩改期"},
			{"title":"彩排","due":"2026-12-26","relation":"related","candidateRef":"c1","relative":{"targetRef":"batch:0","offsetDays":-2,"workdays":false},"blockedByRefs":["batch:0","c9","batch:1","batch:0"]},
			{"title":"只读项更新尝试","due":"2026-12-29","relation":"update","candidateRef":"c2","waitingFor":"导师确认","fixedDate":true,"relative":{"targetRef":"c9","offsetDays":5}},
			{"title":"无效引用","due":"2026-12-30","relation":"duplicate","candidateRef":"c5"}
		]}`
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": data}}}})
	}))
	t.Cleanup(mock.Close)
	p.endpoint, p.client = mock.URL+"/v1/chat/completions", mock.Client()

	resp, out := e.do("POST", meteorPath, map[string]any{
		"text":    "毕业答辩改到28号，提前两天彩排，导师确认后打印",
		"consent": true,
		"candidates": []map[string]any{
			{"ref": "c1", "title": "毕业答辩", "due": "2026-12-25T14:00"},
			{"ref": "c2", "title": "学院材料截止", "deadline": "2026-12-23", "readOnly": true},
		},
	})
	e.mustStatus(resp, 200, out)
	tasks := out["tasks"].([]any)
	t0 := tasks[0].(map[string]any)
	t1 := tasks[1].(map[string]any)
	t2 := tasks[2].(map[string]any)
	t3 := tasks[3].(map[string]any)
	if t0["relation"] != "update" || t0["candidateRef"] != "c1" {
		t.Fatalf("t0 = %v", t0)
	}
	if rel := t1["relative"].(map[string]any); rel["targetRef"] != "batch:0" || rel["offsetDays"] != float64(-2) {
		t.Fatalf("t1 relative = %v", rel)
	}
	if refs := t1["blockedByRefs"].([]any); len(refs) != 1 || refs[0] != "batch:0" {
		t.Fatalf("t1 blockedByRefs = %v", refs)
	}
	if t2["relation"] != "related" || t2["waitingFor"] != "导师确认" || t2["fixedDate"] != true || t2["relative"] != nil {
		t.Fatalf("read-only update must downgrade and invalid relative dropped: %v", t2)
	}
	if t3["relation"] != nil || t3["candidateRef"] != nil {
		t.Fatalf("unknown candidateRef must clear relation: %v", t3)
	}
}
