package maps

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// AmapPlanner uses the same fixed upstream and hardened client as personal POI
// search. Coordinates are already in GCJ-02 order (longitude,latitude). Neither
// a request URL nor a raw provider error can be returned to callers or logs.
type AmapPlanner struct {
	Client  *http.Client
	BaseURL string
	Key     string
}

func (p AmapPlanner) read(ctx context.Context, path string, fields url.Values, result any) error {
	fields.Set("key", p.Key)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(p.BaseURL, "/")+path+"?"+fields.Encode(), nil)
	if err != nil {
		return ErrUnavailable
	}
	resp, err := p.Client.Do(req)
	if err != nil {
		return ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ErrUnavailable
	}
	const maxSize = 512 << 10
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxSize+1))
	if err != nil || len(b) > maxSize || json.Unmarshal(b, result) != nil {
		return ErrUnavailable
	}
	return nil
}

// RouteMinutes returns travel only. This endpoint has no departure-time
// forecast, so callers must not present this as future traffic or waiting time.
func (p AmapPlanner) RouteMinutes(ctx context.Context, origin, destination, mode string) (int, error) {
	if mode != "driving" && mode != "walking" {
		return 0, ErrInvalid
	}
	var response struct {
		Status string
		Route  struct {
			Paths []struct {
				Cost struct{ Duration json.Number }
			}
		}
	}
	if err := p.read(ctx, "/v5/direction/"+mode, url.Values{
		"origin": {origin}, "destination": {destination}, "show_fields": {"cost"},
	}, &response); err != nil || response.Status != "1" || len(response.Route.Paths) == 0 {
		return 0, ErrUnavailable
	}
	seconds, err := response.Route.Paths[0].Cost.Duration.Int64()
	if err != nil || seconds <= 0 || seconds > 7*24*3600 {
		return 0, ErrUnavailable
	}
	return int((seconds + 59) / 60), nil
}

// ForecastDay is intentionally a daily forecast. The weather service does not
// supply hourly precision for this operation.
type ForecastDay struct {
	Source     string `json:"source"`
	Area       string `json:"area"`
	Date       string `json:"date"`
	ReportedAt string `json:"reportedAt"`
	Day        string `json:"day"`
	Night      string `json:"night"`
	DayTemp    int    `json:"dayTemp"`
	NightTemp  int    `json:"nightTemp"`
}

var ErrOutsideForecast = errors.New("date outside forecast")

// Amap publishes its China forecasts as Beijing wall times.
var beijing = time.FixedZone("CST", 8*60*60)

func (p AmapPlanner) area(ctx context.Context, destination string) (string, error) {
	var body struct {
		Status    string
		Regeocode struct{ AddressComponent struct{ Adcode string } }
	}
	if err := p.read(ctx, "/v3/geocode/regeo", url.Values{"location": {destination}, "extensions": {"base"}}, &body); err != nil || body.Status != "1" {
		return "", ErrUnavailable
	}
	code := body.Regeocode.AddressComponent.Adcode
	if len(code) != 6 || strings.Trim(code, "0123456789") != "" || code == "000000" {
		return "", ErrUnavailable
	}
	return code, nil
}

func validWeatherText(value string, max int) bool {
	return value != "" && utf8.RuneCountInString(value) <= max && strings.IndexFunc(value, func(r rune) bool {
		return !unicode.Is(unicode.Han, r) && r != '-' && r != '·' && r != '～' && !unicode.IsDigit(r)
	}) < 0
}

func (p AmapPlanner) forecast(ctx context.Context, code string, now time.Time) ([]ForecastDay, error) {
	var body struct {
		Status    string
		Forecasts []struct {
			City, Adcode, Reporttime string
			Casts                    []struct {
				Date, Dayweather, Nightweather string
				Daytemp, Nighttemp             json.Number
			}
		}
	}
	if err := p.read(ctx, "/v3/weather/weatherInfo", url.Values{"city": {code}, "extensions": {"all"}}, &body); err != nil || body.Status != "1" || len(body.Forecasts) != 1 {
		return nil, ErrUnavailable
	}
	f := body.Forecasts[0]
	published, err := time.ParseInLocation(time.DateTime, f.Reporttime, beijing)
	if err != nil || published.After(now.Add(5*time.Minute)) || now.Sub(published) > 24*time.Hour || f.Adcode != code || !validWeatherText(f.City, 40) || len(f.Casts) > 7 {
		return nil, ErrUnavailable
	}
	var days []ForecastDay
	for _, d := range f.Casts {
		day, e1 := strconv.Atoi(d.Daytemp.String())
		night, e2 := strconv.Atoi(d.Nighttemp.String())
		if _, e := time.Parse(time.DateOnly, d.Date); e != nil || !validWeatherText(d.Dayweather, 20) || !validWeatherText(d.Nightweather, 20) || e1 != nil || e2 != nil || day < -100 || day > 70 || night < -100 || night > 70 {
			continue
		}
		days = append(days, ForecastDay{Source: "amap", Area: f.City, Date: d.Date, ReportedAt: published.Format(time.RFC3339), Day: d.Dayweather, Night: d.Nightweather, DayTemp: day, NightTemp: night})
	}
	if len(days) == 0 {
		return nil, ErrUnavailable
	}
	return days, nil
}

// ForecastCache coalesces nearby simultaneous reviews without keeping raw
// keys, user IDs or coordinates. The bound includes in-progress lookups.
type ForecastCache struct {
	mu      sync.Mutex
	entries map[[32]byte]*forecastEntry
}

type forecastEntry struct {
	ready chan struct{}
	until time.Time
	days  []ForecastDay
}

func (c *ForecastCache) days(ctx context.Context, p AmapPlanner, user, code string, now time.Time) ([]ForecastDay, error) {
	key := sha256.Sum256([]byte(user + "\x00" + p.Key + "\x00" + code))
	c.mu.Lock()
	if c.entries == nil {
		c.entries = make(map[[32]byte]*forecastEntry)
	}
	if match := c.entries[key]; match != nil && now.Before(match.until) {
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ErrUnavailable
		case <-match.ready:
			if match.days == nil {
				return nil, ErrUnavailable
			}
			return match.days, nil
		}
	}
	for k, entry := range c.entries {
		if !now.Before(entry.until) {
			delete(c.entries, k)
		}
	}
	if len(c.entries) >= 256 {
		c.mu.Unlock()
		return p.forecast(ctx, code, now)
	}
	e := &forecastEntry{ready: make(chan struct{}), until: now.Add(15 * time.Minute)}
	c.entries[key] = e
	c.mu.Unlock()
	var err error
	e.days, err = p.forecast(ctx, code, now)
	c.mu.Lock()
	if err != nil && c.entries[key] == e {
		delete(c.entries, key)
	}
	close(e.ready)
	c.mu.Unlock()
	return e.days, err
}

// Weather returns only the requested calendar date in the destination zone.
func (c *ForecastCache) Weather(ctx context.Context, p AmapPlanner, user, destination, date string, now time.Time) (ForecastDay, error) {
	local := now.In(beijing)
	if date < local.Format(time.DateOnly) || date > local.AddDate(0, 0, 3).Format(time.DateOnly) {
		return ForecastDay{}, ErrOutsideForecast
	}
	code, err := p.area(ctx, destination)
	if err != nil {
		return ForecastDay{}, err
	}
	days, err := c.days(ctx, p, user, code, now)
	if err != nil {
		return ForecastDay{}, err
	}
	last := ""
	for _, day := range days {
		if day.Date == date {
			report, _ := time.Parse(time.RFC3339, day.ReportedAt)
			if now.Sub(report) > 24*time.Hour {
				return ForecastDay{}, ErrUnavailable
			}
			return day, nil
		}
		if day.Date > last {
			last = day.Date
		}
	}
	if date > last && last >= local.Format(time.DateOnly) {
		return ForecastDay{}, ErrOutsideForecast
	}
	return ForecastDay{}, ErrUnavailable
}
