package httpapi

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func testJPEGBase64() string {
	raw := append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, []byte("TIMETABLE-JPEG-PIXELS-NEVER-LOGGED-0123456789")...)
	return base64.StdEncoding.EncodeToString(raw)
}

func TestMeteorCaptureImagesAndRecurrence(t *testing.T) {
	var mode atomic.Int32
	var sawImageURL atomic.Bool
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if strings.Contains(string(b), `"image_url"`) && strings.Contains(string(b), `data:image/jpeg;base64,`) {
			sawImageURL.Store(true)
		}
		if mode.Load() == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"Invalid content type. image_url is only supported by certain models."}}`))
			return
		}
		// Return odd-week, even-week, weekly, and invalid-recurrence items
		data := `{"tasks":[
			{"title":"高等数学","notes":"一教 302","project":"学习","due":"2026-09-07T08:00","recurrence":"every monday until 2026-12-27","weekParity":"all","reminderMinutes":15,"urgent":false},
			{"title":"物理实验（单周）","notes":"实验楼 201","project":"学习","due":"2026-09-09T14:00","recurrence":"every 2 weeks on wednesday until 2026-11-01","weekParity":"odd","reminderMinutes":15,"urgent":true},
			{"title":"形势与政策（双周）","notes":"二教 105","project":"学习","due":"2026-09-16T14:00","recurrence":"every 2 weeks on wednesday until 2026-11-01","weekParity":"even","reminderMinutes":10,"urgent":false},
			{"title":"坏规则课程","notes":"","project":"学习","due":"2026-09-10T10:00","recurrence":"every bogusday","weekParity":"odd","reminderMinutes":5,"urgent":false}
		]}`
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []map[string]any{{"message": map[string]any{"content": data}}}})
	}))
	defer provider.Close()

	t.Setenv("OPENTODO_METEOR_BASE_URL", "https://placeholder.example")
	t.Setenv("OPENTODO_METEOR_API_KEY", "test-secret-r31")
	t.Setenv("OPENTODO_METEOR_MODEL", "vision-model")
	e := newEnv(t, true)
	e.register("owner@example.com")
	e.server.meteor.endpoint = provider.URL
	e.server.meteor.client = provider.Client()

	imgB64 := testJPEGBase64()
	img := map[string]any{"media_type": "image/jpeg", "data": imgB64}

	// 1. Image-only timetable submission (empty text allowed when images present)
	resp, out := e.do("POST", "/api/meteor/parse", map[string]any{
		"text":         "",
		"images":       []any{img},
		"projects":     []string{"学习"},
		"autoClassify": true,
		"consent":      true,
		"zone":         "Asia/Shanghai",
	})
	e.mustStatus(resp, 200, out)
	if !sawImageURL.Load() {
		t.Fatal("expected provider to receive image_url multimodal block")
	}
	rawOut, _ := json.Marshal(out)
	if strings.Contains(string(rawOut), imgB64) {
		t.Fatal("response must never echo raw image bytes")
	}
	tasks := out["tasks"].([]any)
	if len(tasks) != 4 {
		t.Fatalf("expected 4 tasks, got %d", len(tasks))
	}
	t0 := tasks[0].(map[string]any)
	t1 := tasks[1].(map[string]any)
	t2 := tasks[2].(map[string]any)
	t3 := tasks[3].(map[string]any)
	if t0["recurrence"] != "every week until 2026-12-27" && t0["recurrence"] != "every monday until 2026-12-27" {
		t.Fatalf("unexpected canonical recurrence for t0: %v", t0["recurrence"])
	}
	if t1["recurrence"] != "every 2 weeks until 2026-11-01" && t1["recurrence"] != "every 2 weeks on wednesday until 2026-11-01" {
		t.Fatalf("unexpected canonical recurrence for t1: %v", t1["recurrence"])
	}
	if t1["weekParity"] != "odd" || t2["weekParity"] != "even" {
		t.Fatalf("expected odd/even weekParity, got %v / %v", t1["weekParity"], t2["weekParity"])
	}
	if t3["recurrence"] != nil && t3["recurrence"] != "" {
		t.Fatalf("expected invalid recurrence to be dropped cleanly, got %v", t3["recurrence"])
	}
	if t3["weekParity"] != nil && t3["weekParity"] != "" {
		t.Fatalf("expected weekParity cleared when recurrence dropped, got %v", t3["weekParity"])
	}

	// 2. Vision-unsupported provider refusal -> HTTP 422 images_unsupported
	mode.Store(1)
	resp, out = e.do("POST", "/api/meteor/parse", map[string]any{
		"text":    "导入课表",
		"images":  []any{img},
		"consent": true,
	})
	if resp.StatusCode != 422 || errCode(out) != "images_unsupported" {
		t.Fatalf("expected 422 images_unsupported, got %d %v", resp.StatusCode, out)
	}

	// 3. Invalid image bytes (400) & too many images (413)
	resp, out = e.do("POST", "/api/meteor/parse", map[string]any{
		"text":    "x",
		"images":  []any{map[string]any{"media_type": "image/png", "data": imgB64}},
		"consent": true,
	})
	if resp.StatusCode != 400 {
		t.Fatalf("expected 400 for wrong magic bytes, got %d %v", resp.StatusCode, out)
	}
	resp, out = e.do("POST", "/api/meteor/parse", map[string]any{
		"text":    "x",
		"images":  []any{img, img, img, img, img},
		"consent": true,
	})
	if resp.StatusCode != 413 {
		t.Fatalf("expected 413 for >4 images, got %d %v", resp.StatusCode, out)
	}
}

func TestCalendarAgentR31RecurrenceAndMultimodal(t *testing.T) {
	// 1. Direct sanitization checks for set_recurrence, set_reminder, 80 tasks, and recurring creates
	tasks := make([]meteorCalendarTask, 55)
	for i := range tasks {
		tasks[i] = meteorCalendarTask{
			Ref:        fmt.Sprintf("t%d", i+1),
			Title:      fmt.Sprintf("课程 %d", i+1),
			Due:        "2026-09-07T08:00",
			Recurrence: "every monday",
			Recurring:  true,
			ReadOnly:   i == 54,
		}
	}
	in := meteorCalendarAgentInput{
		Text:         "把这些课改成只启用 8 周，提前 15 分钟闹钟提醒",
		Consent:      true,
		Zone:         "Asia/Shanghai",
		SelectedDays: []string{"2026-09-07"},
		Tasks:        tasks,
		Categories:   []string{"学习"},
	}
	if !validateCalendarAgentInput(in) {
		t.Fatal("expected 55-task calendar agent payload with recurrence to validate")
	}

	lead := 15
	urg := true
	wfRes, err := sanitizeCalendarAgentResponse(meteorCalendarAgentResponse{
		Mode: "workflow",
		Operations: []meteorAgentOp{
			{Kind: "set_recurrence", TargetRefs: []string{"t1", "t55"}, Recurrence: "every 2 weeks on monday until 2026-11-01"},
			{Kind: "set_recurrence", TargetRefs: []string{"t2"}, ClearRecurrence: true},
			{Kind: "set_reminder", TargetRefs: []string{"t1", "t2"}, ReminderMinutes: &lead, Urgent: &urg},
			{Kind: "set_recurrence", TargetRefs: []string{"t3"}, Recurrence: "not a valid rule"},
		},
	}, in)
	if err != nil {
		t.Fatalf("sanitize workflow failed: %v", err)
	}
	if len(wfRes.Operations) != 3 {
		t.Fatalf("expected 3 sanitized ops (invalid recurrence dropped), got %+v", wfRes.Operations)
	}
	if len(wfRes.Operations[0].TargetRefs) != 1 || wfRes.Operations[0].TargetRefs[0] != "t1" {
		t.Fatalf("expected readOnly t55 filtered out, got %+v", wfRes.Operations[0].TargetRefs)
	}
	if wfRes.Operations[0].Recurrence != "every 2 weeks on monday until 2026-11-01" {
		t.Fatalf("unexpected recurrence op: %+v", wfRes.Operations[0])
	}
	if !wfRes.Operations[1].ClearRecurrence {
		t.Fatalf("expected clearRecurrence op: %+v", wfRes.Operations[1])
	}
	if wfRes.Operations[2].ReminderMinutes == nil || *wfRes.Operations[2].ReminderMinutes != 15 || wfRes.Operations[2].Urgent == nil || !*wfRes.Operations[2].Urgent {
		t.Fatalf("unexpected set_reminder op: %+v", wfRes.Operations[2])
	}

	// 2. End-to-end multimodal refusal on /api/meteor/calendar-agent -> 422 images_unsupported
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":{"message":"This model does not support vision or image inputs."}}`))
	}))
	defer provider.Close()

	t.Setenv("OPENTODO_METEOR_BASE_URL", "https://placeholder.example")
	t.Setenv("OPENTODO_METEOR_API_KEY", "test-secret-r31-agent")
	t.Setenv("OPENTODO_METEOR_MODEL", "text-only-model")
	e := newEnv(t, true)
	e.register("owner@example.com")
	e.server.meteor.endpoint = provider.URL
	e.server.meteor.client = provider.Client()

	resp, out := e.do("POST", "/api/meteor/calendar-agent", map[string]any{
		"text":    "导入这张单双周课表",
		"images":  []any{map[string]any{"media_type": "image/jpeg", "data": testJPEGBase64()}},
		"consent": true,
		"zone":    "Asia/Shanghai",
	})
	if resp.StatusCode != 422 || errCode(out) != "images_unsupported" {
		t.Fatalf("expected 422 images_unsupported from calendar-agent, got %d %v", resp.StatusCode, out)
	}
}
