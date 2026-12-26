package httpapi

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/OpenTodoApp/opentodo/internal/assistant"
)

// assistant-memory 2.3 ("Told once"): a consent to the disclosure before memory
// keeps counting; the person is told once, the assistant keeps working, Got it
// hides it for every device, and a new consent names memory.
func TestMemoryNotice(t *testing.T) {
	e, llm, _ := assistantEnv(t)
	e.enableAssistant(nil)
	out := e.consentAssistant("anthropic")
	if out["memory_notice"] != false || !slices.Contains(toStrings(out["fields"]), "your memory items, with every message") {
		t.Fatalf("current consent: %v", out)
	}
	ageConsent(t, e, assistant.MemoryDisclosureVersion-1)
	resp, out := e.do("GET", "/api/v1/me/assistant", nil)
	e.mustStatus(resp, 200, out)
	if out["memory_notice"] != true || out["disclosure_notice"] != false || out["consented"] != true {
		t.Fatalf("version 5 consent: %v", out)
	}
	// The assistant keeps working, and the turn's instructions carry the memory.
	e.syncOps("devA", rop("m1", "memory", "mem1", "text", "Does not work on Fridays", 1), rop("m2", "memory", "mem1", "position", 1, 1),
		rop("ms", "meteor_memory", "s1", "value", `{"label":"private-schedule-rule"}`, 1))
	if code, _, events := e.turn(ask("plan my week")); code != 200 || len(named(events, "done")) != 1 {
		t.Fatalf("turn with the notice: %d %v", code, events)
	}
	llm.mu.Lock()
	body, _ := json.Marshal(llm.bodies[len(llm.bodies)-1]["system"])
	request, _ := json.Marshal(llm.bodies[len(llm.bodies)-1])
	llm.mu.Unlock()
	if strings.Contains(string(request), "private-schedule-rule") {
		t.Fatal("generic assistant received private schedule memory")
	}
	if !strings.Contains(string(body), "Does not work on Fridays") || !strings.Contains(string(body), "stated preferences") {
		t.Fatalf("system text: %s", body)
	}
	resp, out = e.do("POST", "/api/v1/me/assistant/disclosure-seen", nil)
	e.mustStatus(resp, 200, out)
	if out["memory_notice"] != false {
		t.Fatalf("after Got it: %v", out)
	}
	// A consent before the complete list hears both, once.
	ageConsent(t, e, 2)
	if _, err := e.sync.DB().Exec(`UPDATE assistant_consent SET seen_version = 0`); err != nil {
		t.Fatal(err)
	}
	_, out = e.do("GET", "/api/v1/me/assistant", nil)
	if out["memory_notice"] != true || out["disclosure_notice"] != true {
		t.Fatalf("version 2 consent: %v", out)
	}
}

// "Memory stays in the app": the export carries memory for the person's
// session and full tokens, never for read or agent tokens.
func TestExportMemoryByScope(t *testing.T) {
	e := ownerEnv(t)
	e.syncOps("devA", rop("m1", "memory", "mem1", "text", "Anna is my manager", 1), rop("m2", "memory", "mem2", "deleted_at", 5, 1),
		rop("s1", "meteor_memory", "rule1", "value", `{"minutes":20}`, 1), rop("s2", "meteor_memory", "rule2", "deleted_at", 5, 1))
	resp, out := e.do("GET", "/api/v1/export", nil)
	e.mustStatus(resp, 200, out)
	if list, _ := out["memory"].([]any); len(list) != 2 {
		t.Fatalf("session export memory = %v", out["memory"])
	}
	if list, _ := out["meteor_memory"].([]any); len(list) != 2 {
		t.Fatal("full export must include schedule rules and tombstones")
	}
	bc := e.bearerClient()
	for scope, want := range map[string]bool{"full": true, "read": false, "agent": false} {
		secret := e.token(scope)
		resp, out := bc.do("GET", "/api/v1/export", nil, "Authorization", "Bearer "+secret)
		bc.mustStatus(resp, 200, out)
		if _, has := out["meteor_memory"]; has != want {
			t.Fatalf("%s token export has private schedule memory: %v", scope, has)
		}
		if _, has := out["memory"]; has != want {
			t.Fatalf("%s token export has memory: %v", scope, has)
		}
	}
}

// Older clients already advanced past unknown rules. An upgrade can get just
// the winning fields without rewinding or advancing the ordinary cursor.
func TestMeteorMemorySyncUpgrade(t *testing.T) {
	e := ownerEnv(t)
	out := e.syncOps("devA", rop("t1", "task", "t1", "title", "unrelated", 1),
		rop("m1", "meteor_memory", "r1", "value", `{"minutes":15}`, 1),
		rop("m2", "meteor_memory", "r1", "value", `{"minutes":25}`, 2))
	base := out["cursor"]
	body := map[string]any{"device": "devB", "cursor": base, "ops": []any{}}
	resp, out := e.do("POST", "/api/v1/sync", body)
	e.mustStatus(resp, 200, out)
	if _, ok := out["meteorMemoryNext"]; ok || len(out["ops"].([]any)) != 0 {
		t.Fatal("old client should not receive replay")
	}
	body["meteorMemoryAfter"] = ""
	resp, out = e.do("POST", "/api/v1/sync", body)
	e.mustStatus(resp, 200, out)
	ops := out["ops"].([]any)
	if out["meteorMemoryNext"] != "" || out["cursor"] != base || out["hasMore"] != false || len(ops) != 1 ||
		ops[0].(map[string]any)["value"] != `{"minutes":25}` {
		t.Fatal("expected one winning field with the cursor unchanged")
	}
}
