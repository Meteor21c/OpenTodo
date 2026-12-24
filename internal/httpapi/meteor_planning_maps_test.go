package httpapi

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/OpenTodoApp/opentodo/internal/maps"
)

const planningPath = "/api/meteor/planning/"

func TestMeteorPlanningMapsAccess(t *testing.T) {
	e := newEnv(t, true)
	var hits atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { hits.Add(1); w.WriteHeader(500) }))
	defer provider.Close()
	e.server.meteorMaps.baseURL = provider.URL
	e.server.meteorMaps.client = provider.Client()
	point := map[string]any{"lat": 30.52, "lon": 114.36}
	inputs := map[string]any{"weather": map[string]any{"date": "2026-12-24", "destination": point}, "route": map[string]any{"mode": "walking", "destination": point, "origin": map[string]float64{"lat": 30.54, "lon": 114.35}}, "resolve": map[string]string{"query": "图书馆"}}
	probe := func(c *env, code int, headers ...string) {
		t.Helper()
		for path, in := range inputs {
			res, out := c.do("POST", planningPath+path, in, headers...)
			c.mustStatus(res, code, out)
		}
		if hits.Load() != 0 {
			t.Fatal("refused lookup reached provider")
		}
	}
	probe(e, 401)
	e.register("user@example.com")
	probe(e, 409)
	meteorDo(e, "PUT", "/api/meteor/maps-key", map[string]string{"key": "map-test-account"}, 200)
	probe(e, 403, "Authorization", "Bearer "+e.token("full"))
	for path, in := range map[string]any{
		"weather": map[string]any{"date": "2026-02-30", "destination": point},
		"route":   map[string]any{"mode": "/other", "origin": point, "destination": point},
		"resolve": map[string]any{"query": "馆", "notes": "drop this"},
	} {
		meteorDo(e, "POST", planningPath+path, in, 400)
	}
	other := newClientFor(e)
	other.register("other@example.com")
	probe(other, 409)
	if err := e.server.maps.Save(t.Context(), maps.Settings{Enabled: false}); err != nil {
		t.Fatal(err)
	}
	probe(e, 409)
	if err := e.server.maps.Save(t.Context(), maps.Settings{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	meteorDo(e, "PUT", "/api/v1/encryption/keys", keyRecord(1, 1), 201)
	probe(e, 409)
}

func TestMeteorPlanningProviderContract(t *testing.T) {
	e := newEnv(t, true)
	e.register("user@example.com")
	e.now.Freeze(time.Date(2026, 12, 24, 3, 0, 0, 0, time.UTC))
	var forecasts, geo, routes atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" || q.Get("key") != "map-test-account" {
			t.Error("wrong credentials or forwarded headers")
		}
		switch r.URL.Path {
		case "/v3/geocode/regeo":
			geo.Add(1)
			if len(q) != 3 || q.Get("location") == "" {
				t.Error("unexpected geocode arguments")
			}
			fmt.Fprint(w, `{"status":"1","regeocode":{"addressComponent":{"adcode":"420106"}}}`)
		case "/v3/weather/weatherInfo":
			forecasts.Add(1)
			if len(q) != 3 || q.Get("city") != "420106" || q.Get("extensions") != "all" {
				t.Error("weather request must use district only")
			}
			fmt.Fprint(w, `{"status":"1","forecasts":[{"city":"武昌区","adcode":"420106","reporttime":"2026-12-24 08:00:00","casts":[{"date":"2026-12-24","dayweather":"小雨","nightweather":"阴","daytemp":"10","nighttemp":"5"},{"date":"2026-12-25","dayweather":"晴","nightweather":"晴","daytemp":"11","nighttemp":"3"}]}]}`)
		case "/v5/direction/walking", "/v5/direction/driving":
			routes.Add(1)
			lat, lon := wgs84ToGCJ02(30.52, 114.36)
			if len(q) != 4 || q.Get("show_fields") != "cost" || q.Get("origin") == "" || q.Get("destination") != fmt.Sprintf("%.6f,%.6f", lon, lat) {
				t.Error("wrong travel query")
			}
			fmt.Fprint(w, `{"status":"1","route":{"paths":[{"cost":{"duration":"1900"}}]}}`)
		case "/v3/place/text":
			if q.Get("keywords") != "图书馆" || q.Get("offset") != "5" {
				t.Error("unexpected place query")
			}
			fmt.Fprint(w, `{"status":"1","pois":[{"name":"图书馆","location":"114.36,30.52"}]}`)
		default:
			t.Error("unexpected provider path")
			w.WriteHeader(404)
		}
	}))
	defer provider.Close()
	e.server.meteorMaps.baseURL = provider.URL
	e.server.meteorMaps.client = provider.Client()
	meteorDo(e, "PUT", "/api/meteor/maps-key", map[string]string{"key": "map-test-account"}, 200)
	point := map[string]float64{"lat": 30.52, "lon": 114.36}
	weather := func(date string, code int) map[string]any {
		t.Helper()
		return meteorDo(e, "POST", planningPath+"weather", map[string]any{"date": date, "destination": point}, code)
	}
	if v := weather("2026-12-24", 200); v["area"] != "武昌区" || v["day"] != "小雨" || v["reportedAt"] != "2026-12-24T08:00:00+08:00" {
		t.Fatalf("weather = %v", v)
	}
	point["lat"] = 30.521
	if v := weather("2026-12-25", 200); v["day"] != "晴" {
		t.Fatal(v)
	}
	weather("2026-12-26", 422)
	weather("2027-01-01", 422)
	if forecasts.Load() != 1 || geo.Load() != 3 {
		t.Fatalf("same district should reuse forecast: %d %d", forecasts.Load(), geo.Load())
	}
	e.now.Advance(16 * time.Minute)
	weather("2026-12-24", 200)
	if forecasts.Load() != 2 {
		t.Fatal("stale forecast was reused")
	}
	point["lat"] = 30.52
	for _, mode := range []string{"walking", "driving"} {
		v := meteorDo(e, "POST", planningPath+"route", map[string]any{"mode": mode, "destination": point, "origin": map[string]float64{"lat": 30.53, "lon": 114.35}}, 200)
		if v["minutes"] != float64(32) || v["source"] != "amap" || strings.Contains(fmt.Sprint(v), "map-test-account") {
			t.Fatal("route minutes or redaction")
		}
	}
	if routes.Load() != 2 {
		t.Fatal("missing route requests")
	}
	v := meteorDo(e, "POST", planningPath+"resolve", map[string]string{"query": "图书馆"}, 200)
	if len(v["results"].([]any)) != 1 {
		t.Fatal("no place match")
	}
}
