package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func pollMeteorJob(t *testing.T, e *env, path string, wantStatus string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		resp, out := e.do("GET", path, nil)
		e.mustStatus(resp, 200, out)
		if out["status"] == wantStatus {
			return out
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("job at %s did not reach status %q", path, wantStatus)
	return nil
}

func TestMeteorParseJobLifecycleAndIsolation(t *testing.T) {
	e := meteorEnv(t)
	releaseUpstream := make(chan struct{})
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-releaseUpstream
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{
				"message": map[string]string{
					"content": `{"tasks":[{"title":"周一下午开组会","due":"2026-12-28T15:00","notes":"带实验记录","project":"科研","reminderMinutes":15,"urgent":false}]}`,
				},
			}},
		})
	}))
	t.Cleanup(mock.Close)
	e.server.meteor.endpoint, e.server.meteor.client = mock.URL+"/v1/chat/completions", mock.Client()

	resp, out := e.do("POST", "/api/meteor/parse/jobs", map[string]any{
		"text": "周一下午三点开组会", "projects": []string{"科研"}, "autoClassify": true, "consent": true, "zone": "Asia/Shanghai",
	})
	e.mustStatus(resp, http.StatusAccepted, out)
	jobID, _ := out["jobId"].(string)
	if jobID == "" || out["status"] != meteorJobRunning {
		t.Fatalf("expected running jobId, got %v", out)
	}

	// While running, polling returns running and another user cannot read or cancel it.
	resp, poll := e.do("GET", "/api/meteor/parse/jobs/"+jobID, nil)
	e.mustStatus(resp, 200, poll)
	if poll["status"] != meteorJobRunning {
		t.Fatalf("expected running while upstream holds, got %v", poll)
	}

	other := newClientFor(e)
	other.register("member@example.com")
	resp, _ = other.do("GET", "/api/meteor/parse/jobs/"+jobID, nil)
	if resp.StatusCode != 403 && resp.StatusCode != 404 {
		t.Fatalf("expected 403/404 for another user, got %d", resp.StatusCode)
	}

	// Second concurrent job for the same user is rejected while first runs.
	resp, busy := e.do("POST", "/api/meteor/parse/jobs", map[string]any{
		"text": "另一条", "consent": true, "zone": "Asia/Shanghai",
	})
	e.mustStatus(resp, http.StatusServiceUnavailable, busy)

	// Unblock upstream: job finishes cleanly and returns drafts even though POST already completed earlier.
	close(releaseUpstream)
	done := pollMeteorJob(t, e, "/api/meteor/parse/jobs/"+jobID, meteorJobDone)
	res, _ := done["result"].(map[string]any)
	tasks, _ := res["tasks"].([]any)
	if len(tasks) != 1 {
		t.Fatalf("expected 1 parsed task, got %v", done)
	}
	// Result stays readable for a second poll (supports mobile reconnect).
	resp, again := e.do("GET", "/api/meteor/parse/jobs/"+jobID, nil)
	e.mustStatus(resp, 200, again)
	if again["status"] != meteorJobDone {
		t.Fatalf("expected done on repeat poll, got %v", again)
	}
}

func TestMeteorParseJobExplicitCancelStopsUpstream(t *testing.T) {
	e := meteorEnv(t)
	started := make(chan struct{})
	canceled := make(chan struct{})
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		close(started)
		<-r.Context().Done()
		close(canceled)
	}))
	t.Cleanup(mock.Close)
	e.server.meteor.endpoint, e.server.meteor.client = mock.URL+"/v1/chat/completions", mock.Client()

	resp, out := e.do("POST", "/api/meteor/parse/jobs", map[string]any{
		"text": "测试取消", "consent": true, "zone": "Asia/Shanghai",
	})
	e.mustStatus(resp, http.StatusAccepted, out)
	jobID := out["jobId"].(string)

	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream never started")
	}

	resp, del := e.do("DELETE", "/api/meteor/parse/jobs/"+jobID, nil)
	e.mustStatus(resp, 200, del)
	if del["status"] != meteorJobCanceled {
		t.Fatalf("expected canceled status, got %v", del)
	}
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream context was not canceled on DELETE")
	}

	// Wait briefly for goroutine cleanup, then confirm polling reports canceled.
	e.server.meteorJobs.wg.Wait()
	resp, poll := e.do("GET", "/api/meteor/parse/jobs/"+jobID, nil)
	e.mustStatus(resp, 200, poll)
	if poll["status"] != meteorJobCanceled {
		t.Fatalf("expected canceled after DELETE, got %v", poll)
	}
}

func TestMeteorParseJobPropagatesImagesUnsupportedAndCalAgentThink(t *testing.T) {
	e := meteorEnv(t)
	var mode atomic.Int32
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if mode.Load() == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"this model does not support image input"}}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{
				"message": map[string]string{
					"content": "<think>先分析下本周安排</think>\n```json\n{\"mode\":\"answer\",\"reply\":\"• 周一记得带实验记录\"}\n```",
				},
			}},
		})
	}))
	t.Cleanup(mock.Close)
	e.server.meteor.endpoint, e.server.meteor.client = mock.URL+"/v1/chat/completions", mock.Client()

	img := map[string]any{"media_type": "image/jpeg", "data": testJPEGBase64()}
	mode.Store(1)
	resp, out := e.do("POST", "/api/meteor/parse/jobs", map[string]any{
		"text": "识别课表", "consent": true, "zone": "Asia/Shanghai",
		"images": []any{img},
	})
	e.mustStatus(resp, http.StatusAccepted, out)
	jobID := out["jobId"].(string)
	errored := pollMeteorJob(t, e, "/api/meteor/parse/jobs/"+jobID, meteorJobFailed)
	errObj, _ := errored["error"].(map[string]any)
	if errObj["code"] != "images_unsupported" {
		t.Fatalf("expected images_unsupported error, got %v", errored)
	}

	// Calendar agent async job with <think> + markdown fence.
	mode.Store(2)
	resp, calOut := e.do("POST", "/api/meteor/calendar-agent/jobs", map[string]any{
		"text": "这周要准备什么", "consent": true, "zone": "Asia/Shanghai",
		"selectedDays": []string{"2026-12-28"},
	})
	e.mustStatus(resp, http.StatusAccepted, calOut)
	calJobID := calOut["jobId"].(string)
	calDone := pollMeteorJob(t, e, "/api/meteor/calendar-agent/jobs/"+calJobID, meteorJobDone)
	calRes, _ := calDone["result"].(map[string]any)
	if calRes["mode"] != "answer" || calRes["reply"] != "• 周一记得带实验记录" {
		t.Fatalf("unexpected calendar agent result: %v", calDone)
	}
}
