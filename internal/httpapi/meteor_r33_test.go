package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const calendarR33 = "/api/meteor/calendar-agent"

func meteorR33Request(mode, text string) map[string]any {
	return map[string]any{"text": text, "consent": true, "mode": mode, "resultVersion": 2}
}

func meteorR33Provider(t *testing.T, e *env, serve func(int, []byte, *http.Request) (string, string)) *atomic.Int32 {
	t.Helper()
	calls := &atomic.Int32{}
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
			return
		}
		content, finish := serve(int(calls.Add(1)), raw, r)
		if finish == "timeout" {
			w.WriteHeader(504)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": content}, "finish_reason": finish}}, "usage": map[string]int{"prompt_tokens": 123, "completion_tokens": 45}})
	}))
	t.Cleanup(mock.Close)
	e.server.meteor.endpoint, e.server.meteor.client = mock.URL+"/v1/chat/completions", mock.Client()
	return calls
}

func TestMeteorModelLedClarification(t *testing.T) {
	for _, mode := range []string{"quick", "check", "plan"} {
		t.Run(mode, func(t *testing.T) {
			e := meteorEnv(t)
			const request = "请按这张课表调整实验课到周四第六节，上课前提醒"
			const complete = "按课表录入：周一第1节 8:00 上实验课，周四第6节 14:00 上写作课"
			calls := meteorR33Provider(t, e, func(n int, raw []byte, _ *http.Request) (string, string) {
				if !strings.Contains(string(raw), "提前多久") || !strings.Contains(string(raw), "节次时间") {
					t.Error("missing guidance on asking for actual gaps")
				}
				if n <= 2 && !strings.Contains(string(raw), request) {
					t.Error("original request missing at provider")
				}
				switch n {
				case 1:
					return `{"kind":"clarify","reason":"missing_source","question":"实验课改到周四第六节。请补充原表、节次时间和提醒提前量。","actions":["reply"],"quickReplies":["提前10分钟","提前15分钟"],"tasks":[]}`, "stop"
				case 2:
					return `{"mode":"clarify","clarify":{"reason":"missing_source","question":"实验课改到周四。第六节几点开始？","actions":["reply","reply","write"],"quickReplies":["两点","三点","两点"]}}`, "stop"
				case 3:
					return `{"kind":"clarify","question":"哪一周开始？","actions":["reply","reply","write"],"tasks":[],"quickReplies":["这周","下周","这周"]}`, "stop"
				default:
					if !strings.Contains(string(raw), complete) {
						t.Error("complete timetable missing at provider")
					}
					return `{"kind":"drafts","tasks":[{"title":"实验课"},{"title":"写作课"}]}`, "stop"
				}
			})
			in := meteorR33Request(mode, request)
			out := meteorDo(e, "POST", meteorPath, in, 200)
			if out["kind"] != "clarify" || out["reason"] != "missing_source" || len(out["tasks"].([]any)) != 0 || len(out["actions"].([]any)) != 4 || out["diagnostics"] == nil || !strings.Contains(fmt.Sprint(out["question"]), "周四第六节") {
				t.Fatalf("invalid model clarification: %v", out)
			}
			cal := meteorDo(e, "POST", calendarR33, in, 200)
			if cal["mode"] != "clarify" || cal["diagnostics"] == nil || fmt.Sprint(cal["clarify"].(map[string]any)["actions"]) != "[attach paste choose_source text_only]" || calls.Load() != 2 || !strings.Contains(fmt.Sprint(cal["clarify"]), "第六节几点开始") {
				t.Fatalf("expected two model calls and calendar question: %v (%d)", cal, calls.Load())
			}
			in["sourceProvided"] = true
			out = meteorDo(e, "POST", meteorPath, in, 200)
			if out["kind"] != "clarify" || fmt.Sprint(out["actions"]) != "[reply]" || fmt.Sprint(out["quickReplies"]) != "[这周 下周]" {
				t.Fatalf("question lost: %v", out)
			}
			out = meteorDo(e, "POST", meteorPath, meteorR33Request(mode, complete), 200)
			if len(out["tasks"].([]any)) != 2 || calls.Load() != 4 {
				t.Fatal("complete text intercepted")
			}
		})
	}
}

func TestMeteorPendingReminderScope(t *testing.T) {
	e := meteorEnv(t)
	calls := meteorR33Provider(t, e, func(n int, raw []byte, _ *http.Request) (string, string) {
		if n == 1 && !strings.Contains(string(raw), `pendingDraftCount`) {
			t.Error("missing preview context")
		}
		return `{"mode":"draft_reminder","reminderMinutes":15}`, "stop"
	})
	in := meteorR33Request("quick", "这些都提前一刻钟提醒")
	in["pendingDraftCount"] = 2
	out := meteorDo(e, "POST", calendarR33, in, 200)
	if out["mode"] != "draft_reminder" || out["reminderMinutes"] != float64(15) {
		t.Fatal(out)
	}
	in["pendingDraftCount"] = 0
	meteorDo(e, "POST", calendarR33, in, 502)
	in["pendingDraftCount"] = 61
	meteorDo(e, "POST", calendarR33, in, 400)
	if calls.Load() != 2 {
		t.Fatal("invalid input reached the provider")
	}
	ctx := meteorCalendarAgentInput{meteorControls: meteorControls{ResultVersion: 2}, PendingDraftCount: 1}
	for _, raw := range []string{`{}`, `{"reminderMinutes":-1}`, `{"reminderMinutes":40321}`, `{"defaultReminder":true,"clearReminder":true}`, `{"clearReminder":true,"reminderMinutes":0}`} {
		var response meteorCalendarAgentResponse
		if err := json.Unmarshal([]byte(raw), &response); err != nil {
			t.Fatal(err)
		}
		response.Mode = "draft_reminder"
		if _, err := sanitizeCalendarAgentResponse(response, ctx); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
}

func TestMeteorR33CapabilitiesAndSharing(t *testing.T) {
	e := meteorEnv(t)
	requests := make(chan []byte, 10)
	calls := meteorR33Provider(t, e, func(n int, raw []byte, _ *http.Request) (string, string) {
		requests <- raw
		if n == 4 {
			return `{"kind":"plan","answer":"先准备讲义。","tasks":[]}`, "stop"
		}
		if n == 5 {
			return `{"mode":"answer","reply":"先准备讲义。"}`, "stop"
		}
		return `{"tasks":[{"title":"讨论","due":"2026-12-26T10:00"}]}`, "stop"
	})
	p := e.server.meteor
	cap := meteorCapability{Endpoint: p.endpoint, GroupID: &p.groupID, Model: p.model, Effort: []string{"low", "medium", "high"}, JSONObject: true, QuickTokens: 768}
	p.verified = []meteorCapability{cap}
	in := meteorR33Request("quick", "明天十点讨论")
	in["shareCandidates"], in["autoLocation"], in["autoClassify"], in["shareLocation"] = true, true, true, true
	in["candidates"] = []any{map[string]any{"ref": "c1", "title": "candidate-one", "notes": "hidden-body", "location": "hidden-place", "fixedDate": true}}
	in["history"] = []any{map[string]any{"role": "user", "text": "hidden-history"}}
	in["projects"], in["personalProjects"] = []string{"hidden-category"}, []string{"hidden-project"}
	in["locationContext"] = map[string]any{"recentCities": []string{"hidden-city"}}
	in["operationId"] = "sample-operation-0001"
	quick := meteorDo(e, "POST", meteorPath, in, 200)
	quickRaw := <-requests
	var actual map[string]any
	if json.Unmarshal(quickRaw, &actual) != nil || actual["reasoning_effort"] != "low" || actual["max_tokens"] != float64(768) || actual["response_format"].(map[string]any)["type"] != "json_object" {
		t.Fatalf("options absent: %v", actual)
	}
	for _, no := range []string{"hidden-", "candidate-one", "sample-operation", "operationId", "shareCandidates", "connection", "consent", "resultVersion", "test-secret-only"} {
		if strings.Contains(string(quickRaw), no) {
			t.Errorf("quick request contains %q", no)
		}
	}
	diag := quick["diagnostics"].(map[string]any)
	attempt := diag["attempts"].([]any)[0].(map[string]any)
	first, exists := attempt["firstTokenMs"]
	if quick["effort"] != "low" || !exists || first != nil || attempt["requestBytes"] != float64(len(quickRaw)) || attempt["inputTokens"] != float64(123) || attempt["outputTokens"] != float64(45) || strings.Contains(fmt.Sprint(diag), "讨论") {
		t.Fatalf("diagnostics missing or unsafe: %v", diag)
	}
	meteorDo(e, "POST", meteorPath, map[string]any{"text": in["text"], "consent": true, "autoLocation": true}, 200)
	legacy := <-requests
	t.Logf("identical quick input, mock upstream JSON: legacy %d bytes, version 2 %d bytes", len(legacy), len(quickRaw))
	if len(quickRaw) >= len(legacy) || strings.Contains(string(legacy), "reasoning_effort") {
		t.Fatal("quick prompt not shorter, or legacy contract changed")
	}
	in["mode"], in["selectedOnly"], in["shareLocation"], in["operationId"] = "check", true, false, "sample-operation-0002"
	checked := meteorDo(e, "POST", meteorPath, in, 200)
	check := string(<-requests)
	if !strings.Contains(check, "candidate-one") || strings.Contains(check, "hidden-") || checked["effort"] != "medium" {
		t.Fatalf("wrong check scope: %v", check)
	}
	in["mode"], in["text"], in["operationId"] = "plan", "按截止与优先级规划", "sample-operation-0003"
	planned := meteorDo(e, "POST", meteorPath, in, 200)
	plan := string(<-requests)
	if planned["kind"] != "plan" || planned["effort"] != "high" || !strings.Contains(plan, "fixedDate") || !strings.Contains(plan, "readOnly") || strings.Contains(plan, "hidden-") {
		t.Fatalf("wrong plan scope: %v", plan)
	}
	cal := meteorR33Request("plan", "安排优先级")
	cal["tasks"] = []any{map[string]any{"ref": "t1", "title": "selected-item", "location": "hidden-place", "notes": "hidden-body", "blockedByRefs": []string{"t2"}}}
	cal["shareCandidates"], cal["selectedOnly"], cal["categories"], cal["writableProjects"] = true, true, []string{"hidden-category"}, []any{map[string]string{"name": "hidden-project"}}
	out := meteorDo(e, "POST", calendarR33, cal, 200)
	calRaw := string(<-requests)
	if out["mode"] != "answer" || strings.Contains(calRaw, "hidden-") || strings.Contains(calRaw, "blockedByRefs") || !strings.Contains(calRaw, "selected-item") || calls.Load() != 5 {
		t.Fatalf("wrong calendar scope: %v", calRaw)
	}
}

func TestMeteorR33ExactCapabilityMatch(t *testing.T) {
	const sample = `[{"endpoint":"https://provider.example/v1/chat/completions","groupId":8,"model":"model-x","effort":["low"],"jsonObject":true,"quickTokens":900}]`
	t.Setenv("OPENTODO_METEOR_VERIFIED_CAPABILITIES", sample)
	caps := meteorCapabilities()
	if len(caps) != 1 {
		t.Fatalf("missing capability: %v", caps)
	}
	c := meteorControls{Mode: "quick", ResultVersion: 2}
	for _, p := range []meteorParser{{endpoint: caps[0].Endpoint, model: "other", groupID: 8}, {endpoint: caps[0].Endpoint, model: "model-x", groupID: 9}, {endpoint: caps[0].Endpoint + "-other", model: "model-x", groupID: 8}} {
		p.verified = caps
		if got := p.modelOptions(c, "安排讲座", 0, 0, 0, 3000); got.effort != "default" || got.jsonObject || got.tokens != 3000 {
			t.Fatalf("unauthorized options: %v", got)
		}
	}
	t.Setenv("OPENTODO_METEOR_VERIFIED_CAPABILITIES", strings.Replace(sample, "groupId", "wrongGroup", 1))
	if len(meteorCapabilities()) != 0 {
		t.Fatal("malformed capabilities ignored scope")
	}
	t.Setenv("OPENTODO_METEOR_VERIFIED_CAPABILITIES", strings.Replace(sample, `"groupId":8,`, "", 1))
	if len(meteorCapabilities()) != 0 {
		t.Fatal("missing group must not grant options to the standalone connection")
	}
}

func TestMeteorR33ValidationAndNoRetry(t *testing.T) {
	e := meteorEnv(t)
	cases := []struct {
		content, finish string
		status          int
	}{
		{`{"tasks":[]}`, "stop", 502}, {`{"tasks":[{}]}`, "stop", 502}, {`{"kind":"clarify","tasks":[],"question":"补充？","actions":["save"]}`, "stop", 502},
		{`{"tasks":[{"title":"一"}],"requiredIndices":[1],"followUp":"哪天？"}`, "stop", 502},
		{`{"tasks":[{"title":"一"}]}`, "length", 502}, {`{"tasks":[{"title":"一`, "stop", 502}, {`无关回复`, "stop", 502},
		{`{"tasks":[{"title":"一"}]}`, "content_filter", 502}, {``, "timeout", 504}, {`{"tasks":[{"title":"test-secret-only"}]}`, "stop", 502},
		{`{"tasks":[{"title":"一"}, {"title":""}, {"title":"三","blockedByRefs":["batch:1"]}],"requiredIndices":[2],"followUp":"第三项哪天？"}`, "stop", 200},
		{`{"tasks":[{"title":"尾逗号,]保留",},],}`, "stop", 200},
	}
	calls := meteorR33Provider(t, e, func(n int, _ []byte, _ *http.Request) (string, string) {
		if n > len(cases) {
			t.Error("extra repair attempt")
			return "", "stop"
		}
		c := cases[n-1]
		return c.content, c.finish
	})
	for i, c := range cases {
		out := meteorDo(e, "POST", meteorPath, meteorR33Request("quick", "明天讲座"), c.status)
		if calls.Load() != int32(i+1) {
			t.Fatalf("unexpected replay at %d: %d", i, calls.Load())
		}
		if i == len(cases)-2 && (fmt.Sprint(out["requiredIndices"]) != "[1]" || !strings.Contains(fmt.Sprint(out["warning"]), "2") || strings.Contains(fmt.Sprint(out["tasks"]), "batch:")) {
			t.Fatalf("invalid partial drafts: %v", out)
		}
		if i == len(cases)-1 && !strings.Contains(fmt.Sprint(out["tasks"]), "尾逗号,]保留") {
			t.Fatalf("corrupted content: %v", out)
		}
	}
}

func TestMeteorR33TextOnlyRepairAndLargeTimetable(t *testing.T) {
	e := meteorEnv(t)
	calls := meteorR33Provider(t, e, func(n int, raw []byte, _ *http.Request) (string, string) {
		if !strings.Contains(string(raw), `"max_tokens":8192`) {
			t.Error("batch budget reduced")
		}
		switch n {
		case 1:
			if !strings.Contains(string(raw), "image_url") {
				t.Error("missing image")
			}
			return `{"tasks":[{"title":"讲座" "due":"2026-12-26T09:00"}]}`, "stop"
		case 2:
			if strings.Contains(string(raw), "image_url") || strings.Contains(string(raw), "image/jpeg") || strings.Contains(string(raw), "private-source") {
				t.Error("repair repeated source")
			}
			return `{"tasks":[{"title":"讲座","due":"2026-12-26T09:00"}]}`, "stop"
		default:
			var tasks []map[string]any
			for i := range 30 {
				tasks = append(tasks, map[string]any{"title": fmt.Sprintf("课程%d", i), "due": "2026-12-28T12:00", "recurrence": "every monday", "durationMinutes": 45})
			}
			content, _ := json.Marshal(map[string]any{"tasks": tasks})
			return string(content), "stop"
		}
	})
	body := meteorR33Request("quick", "private-source")
	body["images"] = []any{map[string]any{"media_type": "image/jpeg", "data": testJPEGBase64()}}
	out := meteorDo(e, "POST", meteorPath, body, 200)
	attempts := out["diagnostics"].(map[string]any)["attempts"].([]any)
	if len(attempts) != 2 || attempts[1].(map[string]any)["repair"] != true || attempts[1].(map[string]any)["images"] != nil {
		t.Fatalf("wrong attempts: %v", attempts)
	}
	out = meteorDo(e, "POST", meteorPath, meteorR33Request("quick", "逐条添加以下三十门课程"), 200)
	list := out["tasks"].([]any)
	if len(list) != 30 || list[29].(map[string]any)["durationMinutes"] != float64(45) || calls.Load() != 3 {
		t.Fatalf("truncated table: %v", out)
	}
}

func TestMeteorR33OperationReplayAndEviction(t *testing.T) {
	e := meteorEnv(t)
	e.now.Freeze(time.Now())
	started := make(chan struct{})
	release := make(chan struct{})
	calls := meteorR33Provider(t, e, func(n int, _ []byte, r *http.Request) (string, string) {
		if n == 1 {
			close(started)
			select {
			case <-release:
			case <-r.Context().Done():
			case <-time.After(3 * time.Second):
			}
		}
		if n == 2 {
			return `{"mode":"answer","reply":"没有任务"}`, "stop"
		}
		return `{"tasks":[{"title":"组会"}]}`, "stop"
	})
	in := meteorR33Request("check", "组会")
	in["operationId"] = "sample-operation-0001"
	const jobs = meteorPath + "/jobs"
	id := meteorDo(e, "POST", jobs, in, 202)["jobId"]
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream did not start")
	}
	if replay := meteorDo(e, "POST", jobs, in, 202); replay["jobId"] != id || replay["status"] != "running" {
		t.Fatalf("duplicate in-flight request: %v", replay)
	}
	close(release)
	pollMeteorJob(t, e, jobs+"/"+id.(string), "done")
	if replay := meteorDo(e, "POST", jobs, in, 202); replay["jobId"] != id || replay["status"] != "done" {
		t.Fatalf("lost completed request: %v", replay)
	}
	if direct := meteorDo(e, "POST", meteorPath, in, 200); direct["kind"] != "drafts" || calls.Load() != 1 {
		t.Fatalf("sync replay billed: %v", direct)
	}
	if cal := meteorDo(e, "POST", calendarR33, in, 200); cal["mode"] != "answer" || calls.Load() != 2 {
		t.Fatalf("route not isolated: %v", cal)
	}
	if done := meteorDo(e, "DELETE", jobs+"/"+id.(string), nil, 200); done["status"] != "done" {
		t.Fatalf("completed job mislabeled: %v", done)
	}
	for i := range 5 {
		e.now.Advance(time.Second)
		in["operationId"] = fmt.Sprintf("sample-operation-%04d", i+2)
		meteorDo(e, "POST", meteorPath, in, 200)
	}
	in["operationId"] = "sample-operation-0001"
	if replay := meteorDo(e, "POST", jobs, in, 202); replay["jobId"] != id || replay["status"] != "error" || replay["error"].(map[string]any)["code"] != "job_expired" {
		t.Fatalf("expected retained receipt: %v", replay)
	}
	meteorDo(e, "POST", meteorPath, in, 404)
	if calls.Load() != 7 {
		t.Fatalf("duplicate model calls: %d", calls.Load())
	}
}

func TestMeteorR33OperationScopeAndGrant(t *testing.T) {
	e, provider := meteorConnectedEnv(t)
	meteorFinish(e, provider.start(e), "connected")
	in := meteorR33Request("check", "组会")
	in["operationId"] = "sample-operation-0001"
	in["connection"] = meteorDo(e, "GET", meteorConnectionPath, nil, 200)["connection"]
	const jobs = meteorPath + "/jobs"
	id := meteorDo(e, "POST", jobs, in, 202)["jobId"].(string)
	pollMeteorJob(t, e, jobs+"/"+id, "done")
	meteorFinish(e, provider.start(e), "connected")
	meteorDo(e, "POST", jobs, in, 409)
	meteorDo(e, "GET", jobs+"/op.sample-operation-0001", nil, 404)
	meteorDo(e, "DELETE", jobs+"/op.sample-operation-0001", nil, 404)
	if old := meteorDo(e, "GET", jobs+"/"+id, nil, 200); old["status"] != "error" || old["result"] != nil {
		t.Fatal("old result exposed")
	}
	meteorDo(e, "DELETE", jobs+"/"+id, nil, 409)
	in["connection"] = meteorDo(e, "GET", meteorConnectionPath, nil, 200)["connection"]
	newID := meteorDo(e, "POST", jobs, in, 202)["jobId"].(string)
	pollMeteorJob(t, e, jobs+"/"+newID, "done")
	provider.mu.Lock()
	defer provider.mu.Unlock()
	if id == newID || provider.chat != 2 {
		t.Fatal("cross-grant replay")
	}
}

func TestMeteorR33CancellationRetainsReceipt(t *testing.T) {
	e := meteorEnv(t)
	started := make(chan struct{})
	calls := meteorR33Provider(t, e, func(n int, _ []byte, r *http.Request) (string, string) {
		if n == 1 {
			close(started)
		}
		select {
		case <-r.Context().Done():
		case <-time.After(3 * time.Second):
		}
		return `{"tasks":[]}`, "stop"
	})
	body := meteorR33Request("quick", "讨论")
	body["operationId"] = "sample-operation-0001"
	const path = meteorPath + "/jobs"
	id := meteorDo(e, "POST", path, body, 202)["jobId"].(string)
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("upstream did not start")
	}
	meteorDo(e, "DELETE", path+"/op.sample-operation-0001", nil, 200)
	e.server.meteorJobs.wg.Wait()
	if replay := meteorDo(e, "POST", path, body, 202); replay["jobId"] != id || replay["status"] != "canceled" || calls.Load() != 1 {
		t.Fatalf("canceled job replayed: %v", replay)
	}
}

func TestMeteorR33CalendarQuestionsAndLimits(t *testing.T) {
	e := meteorEnv(t)
	calls := meteorR33Provider(t, e, func(n int, _ []byte, _ *http.Request) (string, string) {
		switch n {
		case 1:
			return `{"mode":"clarify","clarify":{"question":"哪天？","actions":["reply","save"],"quickReplies":["明天"]}}`, "stop"
		case 2:
			return `{"mode":"create","creates":[{"title":"课程","durationMinutes":45}],"requiredIndices":[0],"followUp":"哪一周开始？","quickReplies":["第一周"]}`, "stop"
		case 3:
			return `{"mode":"workflow","operations":[{"kind":"delete","targetRefs":["t1","t2","t3"]}]}`, "stop"
		default:
			return `{"mode":"clarify","clarify":{"question":"？","actions":["execute"]}}`, "stop"
		}
	})
	in := meteorR33Request("check", "讨论")
	in["shareCandidates"] = true
	var tasks []any
	for i := range 12 {
		tasks = append(tasks, map[string]any{"title": "课程", "ref": fmt.Sprintf("t%d", i+1), "fixedDate": i == 0, "readOnly": i == 1})
	}
	in["tasks"] = tasks[:6]
	meteorDo(e, "POST", calendarR33, in, 400)
	in["tasks"] = tasks[:5]
	q := meteorDo(e, "POST", calendarR33, in, 200)["clarify"].(map[string]any)
	if fmt.Sprint(q["actions"]) != "[reply]" || fmt.Sprint(q["quickReplies"]) != "[明天]" {
		t.Fatalf("unsafe question: %v", q)
	}
	created := meteorDo(e, "POST", calendarR33, in, 200)
	if created["followUp"] == nil || fmt.Sprint(created["requiredIndices"]) != "[0]" || created["creates"].([]any)[0].(map[string]any)["durationMinutes"] != float64(45) {
		t.Fatalf("missing guard: %v", created)
	}
	in["mode"], in["tasks"] = "plan", tasks
	wf := meteorDo(e, "POST", calendarR33, in, 200)
	if fmt.Sprint(wf["operations"].([]any)[0].(map[string]any)["targetRefs"]) != "[t3]" {
		t.Fatalf("fixed or readonly edited: %v", wf)
	}
	meteorDo(e, "POST", calendarR33, in, 502)
	if calls.Load() != 4 {
		t.Fatalf("unexpected attempts: %d", calls.Load())
	}
}

func TestMeteorR33ScopeControlsAtSerialization(t *testing.T) {
	full := meteorControls{ResultVersion: 2, Mode: "plan", ShareCandidates: true, ShareLocation: true, ShareNotes: true}
	for _, item := range []struct {
		name   string
		change func(*meteorInput)
	}{
		{"selected", func(in *meteorInput) { in.SelectedOnly = true }},
		{"noCandidates", func(in *meteorInput) { in.ShareCandidates = false }},
		{"noNotes", func(in *meteorInput) { in.ShareNotes = false }},
		{"noLocation", func(in *meteorInput) { in.ShareLocation = false }},
		{"autoLocationOff", func(in *meteorInput) { in.AutoLocation = false }},
		{"check", func(in *meteorInput) { in.Mode = "check" }},
		{"noRefinement", func(in *meteorInput) { in.Instruction = "" }},
		{"allow", func(in *meteorInput) {}},
	} {
		t.Run(item.name, func(t *testing.T) {
			in := meteorInput{meteorControls: full, AutoLocation: true, Instruction: "修改安排", CurrentDrafts: []meteorDraftSummary{{Title: "课表"}},
				Candidates: []meteorCandidate{{Ref: "c1", Location: "会场", Notes: "备忘", Category: "材料", Recurring: true}}}
			for i := range 6 {
				in.History = append(in.History, meteorTurn{Role: "user", Text: fmt.Sprint(i)})
			}
			item.change(&in)
			in.restrict()
			if item.name == "allow" {
				if len(in.History) != 4 || in.History[0].Text != "2" {
					t.Fatalf("history not bounded: %v", in.History)
				}
			} else if len(in.History) != 0 {
				t.Fatal("private history disclosed")
			}
			if len(in.Candidates) > 0 {
				c := in.Candidates[0]
				if (!in.AutoLocation || !in.ShareLocation) && c.Location != "" || !in.ShareNotes && c.Notes != "" || in.Mode == "plan" && (c.Category != "" || !c.ReadOnly) {
					t.Fatalf("scope not respected: %+v", c)
				}
			}
		})
	}
	in := meteorCalendarAgentInput{meteorControls: full, Text: strings.Repeat("课", 2000), Tasks: []meteorCalendarTask{{Ref: "t1", Title: "会议", Recurrence: "every monday", Location: "私人地址"}}, ViewFrom: "2027-01-04", ViewTo: "2027-01-10"}
	in.restrict()
	if !in.Tasks[0].ReadOnly || in.Tasks[0].Location != "" || !validateCalendarAgentInput(in) {
		t.Fatal("valid v2 weekly request should be allowed without a saved address")
	}
	in.ViewTo = "2027-01-11"
	if validateCalendarAgentInput(in) {
		t.Fatal("accepted a plan spanning more than one week")
	}
	in.ViewTo, in.Text = in.ViewFrom, in.Text+"长"
	if validateCalendarAgentInput(in) {
		t.Fatal("accepted a calendar message over 2000 characters")
	}
}
