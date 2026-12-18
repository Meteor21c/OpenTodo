package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestMeteorLimitsOnlyShareSelectedSpending(t *testing.T) {
	now := time.Date(2026, 1, 1, 1, 2, 3, 0, time.UTC)
	for _, data := range []string{
		"", "null", "true", "{}", "[{}]", `[{"period":"other","limit":10,"used":2}]`,
		`[{"period":"total","limit":10}]`, `[{"period":"total","limit":10,"used":-1}]`,
		`[{"period":"total","limit":10,"used":3,"resetAt":"2027-01-03T00:00:00Z"}]`,
		`[{"period":"1d","limit":0,"used":3}]`, `[{"period":"1d","limit":1,"used":"2"}]`,
		`[{"period":"5h","limit":5,"used":0},{"period":"5h","limit":6,"used":1}]`,
	} {
		if got := meteorSpendingAt(json.RawMessage(data), now); got != nil {
			t.Fatal("unsupported spending metadata was accepted")
		}
	}
	if cap := meteorSpendingAt(json.RawMessage("[]"), now); cap == nil || cap.Limits == nil || len(cap.Limits) != 0 {
		t.Fatal("no key cap was not distinguished from missing metadata")
	}
}

func TestMeteorLimitsExplicitRefreshAndReplacement(t *testing.T) {
	e, f := meteorConnectedEnv(t)
	uid := e.userID()
	f.limits = json.RawMessage(`[{"period":"total","limit":8,"used":0.00025,"secret":"discard-me"},{"period":"1d","limit":2,"used":0,"resetAt":"2027-01-03T00:00:00Z"}]`)
	meteorFinish(e, f.start(e), "connected")
	read := func() *meteorSpending {
		t.Helper()
		out := meteorDo(e, "GET", meteorConnectionPath, nil, 200)
		raw, _ := json.Marshal(out["spending"])
		var snapshot *meteorSpending
		if strings.Contains(string(raw), "discard-me") || json.Unmarshal(raw, &snapshot) != nil {
			t.Fatal("invalid or overbroad limits")
		}
		return snapshot
	}
	old, _ := e.server.personalMeteor(uid)
	if got := read(); got == nil || len(got.Limits) != 2 || got.Limits[0].Used != .00025 || got.Limits[1].ResetAt == nil || f.checks != 0 {
		t.Fatal("reading the initial snapshot triggered a check or lost data")
	}
	e.now.Advance(time.Minute)
	f.limits = json.RawMessage(`[{"period":"total","limit":8,"used":1}]`)
	meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 200)
	current := read()
	if current == nil || len(current.Limits) != 1 || current.Limits[0].Used != 1 || !current.CheckedAt.After(old.Spending.CheckedAt) || f.checks != 1 || f.chat != 0 || f.stream != 0 {
		t.Fatal("explicit check failed or generated model traffic")
	}
	m := e.server.meteorLinks
	if m.applyCheck(uid, old, old.Spending, e.server.now()) != nil || !read().CheckedAt.Equal(current.CheckedAt) {
		t.Fatal("out-of-order response replaced a newer snapshot")
	}
	f.down = true
	meteorDo(e, "POST", meteorConnectionPath+"/check", map[string]any{}, 502)
	if !read().CheckedAt.Equal(current.CheckedAt) {
		t.Fatal("an outage replaced the last observation")
	}
	f.down = false
	f.limits = nil
	meteorFinish(e, f.start(e), "connected")
	if got := read(); got != nil || m.applyCheck(uid, old, current, e.server.now()) == nil || read() != nil {
		t.Fatal("an older provider or a replacement inherited a previous key's usage")
	}
}
