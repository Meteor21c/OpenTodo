package maps

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAmapRefusesUnverifiedData(t *testing.T) {
	var reply atomic.Value
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v3/geocode/regeo" {
			fmt.Fprint(w, `{"status":"1","regeocode":{"addressComponent":{"adcode":"420106"}}}`)
			return
		}
		fmt.Fprint(w, reply.Load().(string))
	}))
	defer provider.Close()
	p := AmapPlanner{Client: provider.Client(), BaseURL: provider.URL, Key: "test-key"}
	now := time.Date(2026, 12, 24, 3, 0, 0, 0, time.UTC)
	const sample = `{"status":"1","forecasts":[{"city":"武昌区","adcode":"420106","reporttime":"2026-12-24 08:00:00","casts":[{"date":"2026-12-24","dayweather":"小雨","nightweather":"阴","daytemp":"10","nighttemp":"5"}]}]}`
	for _, body := range []string{"", `{"status":"0"}`, strings.Replace(sample, "420106", "420107", 1), strings.Replace(sample, "2026-12-24", "2026-12-20", 1), strings.Replace(sample, "2026-12-24", "2026-12-25", 1), strings.Replace(sample, "小雨", "<x>", 1), strings.Replace(sample, "10\"", "100\"", 1)} {
		reply.Store(body)
		var cache ForecastCache
		if _, err := cache.Weather(t.Context(), p, "u", "point", "2026-12-24", now); !errors.Is(err, ErrUnavailable) {
			t.Errorf("expected unverifiable weather error, got %v", err)
		}
	}
	for _, body := range []string{`{"status":"0"}`, `{"status":"1","route":{"paths":[{"cost":{"duration":0}}]}}`, `{"status":"1","route":{"paths":[{"cost":{"duration":"999999999"}}]}}`} {
		reply.Store(body)
		if _, err := p.RouteMinutes(t.Context(), "a", "b", "walking"); !errors.Is(err, ErrUnavailable) {
			t.Fatal("invalid duration accepted")
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := p.RouteMinutes(ctx, "a", "b", "walking"); err != ErrUnavailable {
		t.Fatal("cancelled request or leaked provider error")
	}
}

func TestAmapCoalescingAndIsolation(t *testing.T) {
	var hits atomic.Int64
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v3/geocode/regeo" {
			fmt.Fprint(w, `{"status":"1","regeocode":{"addressComponent":{"adcode":"420106"}}}`)
			return
		}
		hits.Add(1)
		fmt.Fprint(w, `{"status":"1","forecasts":[{"city":"武昌区","adcode":"420106","reporttime":"2026-12-24 08:00:00","casts":[{"date":"2026-12-24","dayweather":"小雨","nightweather":"阴","daytemp":"10","nighttemp":"5"}]}]}`)
	}))
	defer provider.Close()
	var cache ForecastCache
	var wg sync.WaitGroup
	for _, user := range []string{"a", "b"} {
		for _, key := range []string{"k1", "k2"} {
			for range 4 {
				wg.Go(func() {
					p := AmapPlanner{Client: provider.Client(), BaseURL: provider.URL, Key: key}
					if _, err := cache.Weather(t.Context(), p, user, "point", "2026-12-24", time.Date(2026, 12, 24, 3, 0, 0, 0, time.UTC)); err != nil {
						t.Error(err)
					}
				})
			}
		}
	}
	wg.Wait()
	if hits.Load() != 4 {
		t.Errorf("forecast requests = %d, want 4", hits.Load())
	}
}
