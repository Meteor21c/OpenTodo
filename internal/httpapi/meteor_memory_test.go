package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

func TestMeteorScheduleHintScope(t *testing.T) {
	for _, path := range []string{meteorPath, calendarR33} {
		e := meteorEnv(t)
		calls := meteorR33Provider(t, e, func(n int, raw []byte, _ *http.Request) (string, string) {
			body := string(raw)
			if strings.Contains(body, "shareMemory") || strings.Contains(body, "private-activity") || strings.Contains(body, "fourth") || strings.Contains(body, "719") {
				t.Errorf("unexpected context on request %d", n)
			}
			if strings.Contains(body, "scheduleHints") != (n == 1) || strings.Contains(body, "备课") != (n == 1) {
				t.Errorf("wrong preference visibility on request %d", n)
			}
			if path == meteorPath {
				return `{"kind":"drafts","tasks":[{"title":"安排明天"}]}`, "stop"
			}
			return `{"mode":"answer","reply":"建议上午安排。"}`, "stop"
		})
		for n, mode := range []string{"plan", "quick", "check", "plan", "plan", "plan"} {
			in := meteorR33Request(mode, "安排明天")
			in["shareMemory"] = n != 3
			in["shareCandidates"] = n != 4
			in["selectedOnly"] = n == 5
			in["scheduleHints"] = []map[string]any{
				{"kind": "duration", "activity": "private-activity", "minutes": 40},
				{"kind": "duration", "minutes": 45, "activity": "备课"},
				{"kind": "hours", "start": "09:30", "end": "16:30"},
				{"kind": "reminder", "minutes": 0},
				{"kind": "duration", "minutes": 719},
			}
			meteorDo(e, "POST", path, in, 200)
		}
		if calls.Load() != 6 {
			t.Errorf("expected one call per action, got %d", calls.Load())
		}
	}
}
func TestMeteorScheduleHintInvalid(t *testing.T) {
	n := 181
	for _, h := range []meteorScheduleHint{{Kind: "hours", Start: "15:00", End: "13:00"}, {Kind: "break", Start: "1:00", End: "18:00"}, {Kind: "buffer", Minutes: &n}, {Kind: "prefer", Period: "unknown"}, {Kind: "reminder"}, {Kind: "duration", Activity: "自定义", Minutes: &n}} {
		if h.valid() {
			t.Error("invalid hint accepted")
		}
	}
}
