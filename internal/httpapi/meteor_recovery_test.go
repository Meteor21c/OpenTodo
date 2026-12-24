package httpapi

import (
	"net/http"
	"testing"
	"time"
)

func TestMeteorLostReceipt(t *testing.T) {
	for _, path := range []string{meteorPath, calendarR33} {
		t.Run(path, func(t *testing.T) {
			e := meteorEnv(t)
			e.now.Freeze(time.Now())
			const op = "upload-with-lost-receipt"
			jobs := path + "/jobs"
			lookup := jobs + "/op." + op
			finish := make(chan struct{})
			calls := meteorR33Provider(t, e, func(_ int, _ []byte, r *http.Request) (string, string) {
				select {
				case <-finish:
				case <-r.Context().Done():
				case <-time.After(4 * time.Second):
				}
				if path == calendarR33 {
					return `{"mode":"answer","reply":"没有变化"}`, "stop"
				}
				return `{"tasks":[{"title":"图书馆"}]}`, "stop"
			})
			meteorDo(e, "GET", lookup, nil, 404)
			meteorDo(e, "GET", jobs+"/op.short", nil, 404)
			if calls.Load() != 0 {
				t.Fatal("lookup started inference")
			}
			in := meteorR33Request("check", "图书馆")
			in["operationId"] = op
			job := meteorDo(e, "POST", jobs, in, 202)
			id := job["jobId"].(string)
			if snap := meteorDo(e, "GET", lookup, nil, 200); snap["jobId"] != id || snap["status"] != "running" {
				t.Fatal("missing pending receipt")
			}
			other := newClientFor(e)
			other.register("member@example.com")
			for _, method := range []string{"GET", "DELETE"} {
				resp, _ := other.do(method, lookup, nil)
				if resp.StatusCode != 404 && resp.StatusCode != 403 {
					t.Fatal("cross-user operation exposed")
				}
				wrong := map[string]string{meteorPath: calendarR33, calendarR33: meteorPath}[path]
				meteorDo(e, method, wrong+"/jobs/op."+op, nil, 404)
			}
			close(finish)
			snap := pollMeteorJob(t, e, lookup, "done")
			if snap["jobId"] != id || snap["result"] == nil || calls.Load() != 1 {
				t.Fatal("lookup did not recover the original job")
			}
			e.now.Advance(meteorJobTTL + time.Second)
			meteorDo(e, "GET", lookup, nil, 404)
			meteorDo(e, "DELETE", lookup, nil, 404)
			if calls.Load() != 1 {
				t.Fatal("recovery repeated inference")
			}
		})
	}
}

func TestMeteorRecoveryBudgets(t *testing.T) {
	if meteorModelTimeout < 3*time.Minute || meteorJobTimeout <= meteorModelTimeout || meteorUploadTimeout <= 60*time.Second {
		t.Fatal("insufficient time for a detached job")
	}
	c := meteorRegistration(meteorIssuer, "https://calendar.example")
	if c.http.Timeout != meteorModelTimeout || c.http.Transport.(*http.Transport).ResponseHeaderTimeout != meteorModelTimeout {
		t.Fatal("linked account would still stop early")
	}
}
