package httpapi

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	locpkg "github.com/OpenTodoApp/opentodo/internal/location"
	"github.com/OpenTodoApp/opentodo/internal/maps"
	egress "github.com/OpenTodoApp/opentodo/internal/outbound"
	"github.com/OpenTodoApp/opentodo/internal/settings"
	"github.com/OpenTodoApp/opentodo/internal/textutil"
)

const defaultAmapBaseURL = "https://restapi.amap.com"

// Per-user encrypted storage and proxied domestic place search for optional
// personal Amap (高德) Web Service API keys, falling back transparently to the
// proximity-biased built-in geocoder when unconfigured or unavailable.
type meteorMapsStore struct {
	forecasts maps.ForecastCache
	mu        sync.Mutex
	keys      *settings.SecretsFile
	wrapping  *settings.SecretsFile
	client    *http.Client
	limit     *rateLimiter
	baseURL   string
}

func (s *Server) registerMeteorMaps(mux *routes) {
	var store *meteorMapsStore
	if s.cfg.DataDir != "" {
		store = &meteorMapsStore{
			keys:     settings.NewSecretsFile(s.cfg.DataDir, "meteor-maps-keys"),
			wrapping: settings.NewSecretsFile(s.cfg.DataDir, "meteor-wrapping-key"),
			client:   egress.NewClient(&egress.Dialer{}, 8*time.Second),
			limit:    s.limit("meteor.places", 60, time.Minute),
			baseURL:  defaultAmapBaseURL,
		}
	} else {
		store = &meteorMapsStore{
			client:  egress.NewClient(&egress.Dialer{}, 8*time.Second),
			limit:   s.limit("meteor.places", 60, time.Minute),
			baseURL: defaultAmapBaseURL,
		}
	}
	s.meteorMaps = store
	keyPolicy := signedIn.SessionOnly().DemoDenied()
	readPolicy := signedIn.FullTokens()
	mux.handle("GET /api/meteor/maps-key", keyPolicy, s.handleGetMeteorMapsKey)
	mux.handle("PUT /api/meteor/maps-key", keyPolicy, s.handlePutMeteorMapsKey)
	mux.handle("DELETE /api/meteor/maps-key", keyPolicy, s.handleDeleteMeteorMapsKey)
	planning := signedIn.FullTokens().DemoDenied()
	mux.handle("POST /api/meteor/planning/resolve", planning, s.handleMeteorPlanningResolve)
	mux.handle("POST /api/meteor/planning/weather", planning, s.handleMeteorWeather)
	mux.handle("POST /api/meteor/planning/route", planning, s.handleMeteorRoute)
	mux.handle("GET /api/meteor/places/search", readPolicy, s.handleMeteorPlaceSearch)
	mux.handle("GET /api/meteor/places/reverse", readPolicy, s.handleMeteorPlaceReverse)
}

func (m *meteorMapsStore) aead(create bool) (cipher.AEAD, error) {
	if m == nil || m.keys == nil || m.wrapping == nil {
		return nil, errors.New("maps key store unavailable")
	}
	key, err := m.wrapping.Get("v1")
	if err != nil {
		return nil, err
	}
	if key == "" && create {
		key = meteorRandom()
		if err := m.wrapping.Set("v1", key); err != nil {
			return nil, err
		}
	}
	raw, err := base64.RawURLEncoding.DecodeString(key)
	if err != nil || len(raw) != 32 {
		return nil, errors.New("wrapping key unavailable")
	}
	block, err := aes.NewCipher(raw)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func (m *meteorMapsStore) readKey(uid string) (string, error) {
	if m == nil || m.keys == nil {
		return "", nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	enc, err := m.keys.Get(uid)
	if err != nil || enc == "" {
		return "", err
	}
	raw, err := base64.RawURLEncoding.DecodeString(enc)
	if err != nil {
		return "", err
	}
	a, err := m.aead(false)
	if err != nil {
		return "", err
	}
	plain, err := a.Open(nil, nil, raw, []byte("meteor-maps/v1\x00"+uid))
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func (m *meteorMapsStore) writeKey(uid, apiKey string) error {
	if m == nil || m.keys == nil {
		return errors.New("maps key store unavailable")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if apiKey == "" {
		return m.keys.Delete(uid)
	}
	a, err := m.aead(true)
	if err != nil {
		return err
	}
	box := a.Seal(nil, nil, []byte(apiKey), []byte("meteor-maps/v1\x00"+uid))
	return m.keys.Set(uid, base64.RawURLEncoding.EncodeToString(box))
}

func maskAmapKey(k string) string {
	k = strings.TrimSpace(k)
	if k == "" {
		return ""
	}
	r := []rune(k)
	if len(r) <= 4 {
		return "****"
	}
	return "****" + string(r[len(r)-4:])
}

func validAmapKeyFormat(k string) bool {
	if len(k) < 12 || len(k) > 128 {
		return false
	}
	for _, ch := range k {
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' || ch == '-') {
			return false
		}
	}
	return true
}

func (s *Server) handleGetMeteorMapsKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	uid := userFrom(r.Context()).ID
	k, _ := s.meteorMaps.readKey(uid)
	writeJSON(w, http.StatusOK, map[string]any{
		"configured": k != "",
		"masked":     maskAmapKey(k),
	})
}

func (s *Server) handlePutMeteorMapsKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var body struct {
		Key string `json:"key"`
	}
	if err := readJSONLimit(r, &body, 4096); err != nil {
		badBody(w, err)
		return
	}
	clean := strings.TrimSpace(body.Key)
	if !validAmapKeyFormat(clean) {
		writeError(w, http.StatusBadRequest, "invalid_input", "请输入有效的高德 Web 服务 API Key（12–128 位字母或数字）")
		return
	}
	uid := userFrom(r.Context()).ID
	if err := s.meteorMaps.writeKey(uid, clean); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"configured": true,
		"masked":     maskAmapKey(clean),
	})
}

func (s *Server) handleDeleteMeteorMapsKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	uid := userFrom(r.Context()).ID
	if err := s.meteorMaps.writeKey(uid, ""); err != nil {
		s.internal(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"configured": false,
		"masked":     "",
	})
}

func parseOptCoord(raw string, check func(float64) bool) *float64 {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil || !check(v) {
		return nil
	}
	return &v
}

func (s *Server) handleMeteorPlaceSearch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	uid := userFrom(ctx).ID
	if s.meteorMaps != nil && s.meteorMaps.limit != nil && !s.meteorMaps.limit.allow(uid) {
		refuseLimited(w, s.meteorMaps.limit, uid, "地点搜索过于频繁，请稍后再试")
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || utf8.RuneCountInString(q) > maps.MaxQuery {
		writeError(w, http.StatusBadRequest, "invalid_input", "q must be 1 to 200 characters")
		return
	}
	city := trimRunes(r.URL.Query().Get("city"), 48)
	lang := strings.TrimSpace(r.URL.Query().Get("lang"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit < 1 || limit > 10 {
		limit = 6
	}
	biasLat := parseOptCoord(r.URL.Query().Get("lat"), locpkg.ValidLat)
	biasLon := parseOptCoord(r.URL.Query().Get("lon"), locpkg.ValidLon)

	amapKey, _ := s.meteorMaps.readKey(uid)
	var warning string
	if amapKey != "" {
		res, err := s.meteorMaps.searchAmap(ctx, amapKey, q, city, limit, biasLat, biasLon)
		if err == nil && len(res) == 0 {
			if parsed := parseChineseCompoundLocation(q); parsed.VenueName != "" && parsed.VenueName != q {
				amapCity := firstNonEmpty(parsed.City, city)
				if retryRes, retryErr := s.meteorMaps.searchAmap(ctx, amapKey, parsed.VenueName, amapCity, limit, biasLat, biasLon); retryErr == nil && len(retryRes) > 0 {
					res, err = retryRes, nil
				}
			}
		}
		if err == nil && len(res) > 0 {
			writeJSON(w, http.StatusOK, map[string]any{
				"results": wrapPlaceResults(res),
				"source":  "amap",
			})
			return
		}
		if err != nil {
			warning = "amap_fallback"
		}
	}

	// Built-in Photon geocoder with coordinate bias (+ city-prefixed boost if provided).
	if s.maps == nil {
		writeJSON(w, http.StatusOK, map[string]any{"results": []meteorPlaceResult{}, "source": "builtin"})
		return
	}
	primaryQ := q
	if city != "" && !strings.Contains(q, city) && utf8.RuneCountInString(city+" "+q) <= maps.MaxQuery {
		primaryQ = city + " " + q
	}
	results, err := s.maps.SearchWithBias(ctx, primaryQ, lang, limit, biasLat, biasLon)
	if err != nil && primaryQ != q {
		results, err = s.maps.SearchWithBias(ctx, q, lang, limit, biasLat, biasLon)
	} else if err == nil && primaryQ != q && len(results) < limit {
		if more, err2 := s.maps.SearchWithBias(ctx, q, lang, limit, biasLat, biasLon); err2 == nil {
			seen := make(map[string]bool, len(results))
			for _, it := range results {
				seen[fmt.Sprintf("%.4f,%.4f", it.Lat, it.Lon)] = true
			}
			for _, it := range more {
				k := fmt.Sprintf("%.4f,%.4f", it.Lat, it.Lon)
				if !seen[k] && len(results) < limit {
					seen[k] = true
					results = append(results, it)
				}
			}
		}
	}
	if err != nil {
		s.mapRoutes.Error(w, err)
		return
	}
	wrapped := wrapPlaceResults(results)
	if len(wrapped) == 0 {
		if fb, fbErr := s.fallbackBuiltInPlaces(ctx, q, city, lang, limit, biasLat, biasLon); fbErr == nil && len(fb) > 0 {
			wrapped = fb
		}
	}
	out := map[string]any{"results": wrapped, "source": "builtin"}
	if warning != "" {
		out["warning"] = warning
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleMeteorPlaceReverse(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	uid := userFrom(ctx).ID
	if s.meteorMaps != nil && s.meteorMaps.limit != nil && !s.meteorMaps.limit.allow(uid) {
		refuseLimited(w, s.meteorMaps.limit, uid, "地点解析过于频繁，请稍后再试")
		return
	}
	lat := parseOptCoord(r.URL.Query().Get("lat"), locpkg.ValidLat)
	lon := parseOptCoord(r.URL.Query().Get("lon"), locpkg.ValidLon)
	if lat == nil || lon == nil {
		writeError(w, http.StatusBadRequest, "invalid_input", "valid lat and lon are required")
		return
	}
	amapKey, _ := s.meteorMaps.readKey(uid)
	if amapKey != "" {
		if res, err := s.meteorMaps.reverseAmap(ctx, amapKey, *lat, *lon); err == nil && res != nil {
			writeJSON(w, http.StatusOK, map[string]any{"result": res, "source": "amap"})
			return
		}
	}
	if s.maps == nil {
		writeJSON(w, http.StatusOK, map[string]any{"result": nil, "source": "builtin"})
		return
	}
	res, err := s.maps.Reverse(ctx, *lat, *lon, r.URL.Query().Get("lang"))
	if err != nil {
		s.mapRoutes.Error(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"result": res, "source": "builtin"})
}

func (m *meteorMapsStore) searchAmap(ctx context.Context, apiKey, q, city string, limit int, biasLat, biasLon *float64) ([]maps.Result, error) {
	v := url.Values{
		"key":        {apiKey},
		"keywords":   {q},
		"offset":     {strconv.Itoa(limit)},
		"page":       {"1"},
		"extensions": {"base"},
		"output":     {"JSON"},
	}
	if city != "" {
		v.Set("city", city)
		v.Set("citylimit", "false")
	}
	if biasLat != nil && biasLon != nil {
		gLat, gLon := wgs84ToGCJ02(*biasLat, *biasLon)
		v.Set("location", fmt.Sprintf("%.6f,%.6f", gLon, gLat))
		v.Set("sortrule", "weight")
	}
	u := strings.TrimRight(m.baseURL, "/") + "/v3/place/text?" + v.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := m.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("amap http status")
	}
	body, err := readLimited(resp.Body, 256<<10)
	if err != nil {
		return nil, err
	}
	var parsed struct {
		Status string `json:"status"`
		Pois   []struct {
			Name     any `json:"name"`
			Address  any `json:"address"`
			Pname    any `json:"pname"`
			Cityname any `json:"cityname"`
			Adname   any `json:"adname"`
			Location any `json:"location"`
		} `json:"pois"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil || parsed.Status != "1" {
		return nil, errors.New("amap rejected")
	}
	out := make([]maps.Result, 0, len(parsed.Pois))
	for _, p := range parsed.Pois {
		locStr := amapStr(p.Location)
		lonStr, latStr, ok := strings.Cut(locStr, ",")
		if !ok {
			continue
		}
		gLon, err1 := strconv.ParseFloat(strings.TrimSpace(lonStr), 64)
		gLat, err2 := strconv.ParseFloat(strings.TrimSpace(latStr), 64)
		if err1 != nil || err2 != nil || !locpkg.ValidLat(gLat) || !locpkg.ValidLon(gLon) {
			continue
		}
		wLat, wLon := gcj02ToWGS84(gLat, gLon)
		name := textutil.TruncateRunes(amapStr(p.Name), locpkg.MaxName, "")
		addrParts := []string{}
		prefix := strings.TrimSpace(amapStr(p.Cityname) + amapStr(p.Adname))
		if prefix == "" {
			prefix = amapStr(p.Pname)
		}
		if prefix != "" {
			addrParts = append(addrParts, prefix)
		}
		if street := amapStr(p.Address); street != "" {
			addrParts = append(addrParts, street)
		}
		addr := textutil.TruncateRunes(strings.Join(addrParts, " · "), locpkg.MaxAddress, "")
		if name == "" && addr == "" {
			continue
		}
		out = append(out, maps.Result{
			Name:    name,
			Address: addr,
			Lat:     locpkg.Round6(wLat),
			Lon:     locpkg.Round6(wLon),
		})
	}
	return out, nil
}

func (m *meteorMapsStore) reverseAmap(ctx context.Context, apiKey string, wLat, wLon float64) (*maps.Result, error) {
	gLat, gLon := wgs84ToGCJ02(wLat, wLon)
	v := url.Values{
		"key":        {apiKey},
		"location":   {fmt.Sprintf("%.6f,%.6f", gLon, gLat)},
		"extensions": {"base"},
		"output":     {"JSON"},
	}
	u := strings.TrimRight(m.baseURL, "/") + "/v3/geocode/regeo?" + v.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := m.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("amap http status")
	}
	body, err := readLimited(resp.Body, 128<<10)
	if err != nil {
		return nil, err
	}
	var parsed struct {
		Status    string `json:"status"`
		Regeocode struct {
			FormattedAddress any `json:"formatted_address"`
		} `json:"regeocode"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil || parsed.Status != "1" {
		return nil, errors.New("amap regeo rejected")
	}
	addr := textutil.TruncateRunes(amapStr(parsed.Regeocode.FormattedAddress), locpkg.MaxAddress, "")
	if addr == "" {
		return nil, nil
	}
	return &maps.Result{
		Name:    textutil.TruncateRunes(addr, locpkg.MaxName, ""),
		Address: addr,
		Lat:     locpkg.Round6(wLat),
		Lon:     locpkg.Round6(wLon),
	}, nil
}

func amapStr(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(s)
}

// Coordinate conversion between WGS-84 (OpenStreetMap / MapLibre) and GCJ-02 (Amap).
const (
	gcjPi = 3.1415926535897932384626
	gcjA  = 6378245.0
	gcjEE = 0.00669342162296594323
)

func outOfChinaMainland(lat, lon float64) bool {
	return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271
}

func gcjDelta(lat, lon float64) (dLat, dLon float64) {
	x, y := lon-105.0, lat-35.0
	retLat := -100.0 + 2.0*x + 3.0*y + 0.2*y*y + 0.1*x*y + 0.2*math.Sqrt(math.Abs(x))
	retLat += (20.0*math.Sin(6.0*x*gcjPi) + 20.0*math.Sin(2.0*x*gcjPi)) * 2.0 / 3.0
	retLat += (20.0*math.Sin(y*gcjPi) + 40.0*math.Sin(y/3.0*gcjPi)) * 2.0 / 3.0
	retLat += (160.0*math.Sin(y/12.0*gcjPi) + 320*math.Sin(y*gcjPi/30.0)) * 2.0 / 3.0

	retLon := 300.0 + x + 2.0*y + 0.1*x*x + 0.1*x*y + 0.1*math.Sqrt(math.Abs(x))
	retLon += (20.0*math.Sin(6.0*x*gcjPi) + 20.0*math.Sin(2.0*x*gcjPi)) * 2.0 / 3.0
	retLon += (20.0*math.Sin(x*gcjPi) + 40.0*math.Sin(x/3.0*gcjPi)) * 2.0 / 3.0
	retLon += (150.0*math.Sin(x/12.0*gcjPi) + 300.0*math.Sin(x/30.0*gcjPi)) * 2.0 / 3.0

	radLat := lat / 180.0 * gcjPi
	magic := math.Sin(radLat)
	magic = 1 - gcjEE*magic*magic
	sqrtMagic := math.Sqrt(magic)
	dLat = (retLat * 180.0) / ((gcjA * (1 - gcjEE)) / (magic * sqrtMagic) * gcjPi)
	dLon = (retLon * 180.0) / (gcjA / sqrtMagic * math.Cos(radLat) * gcjPi)
	return dLat, dLon
}

func wgs84ToGCJ02(lat, lon float64) (float64, float64) {
	if outOfChinaMainland(lat, lon) {
		return lat, lon
	}
	dLat, dLon := gcjDelta(lat, lon)
	return lat + dLat, lon + dLon
}

func gcj02ToWGS84(lat, lon float64) (float64, float64) {
	if outOfChinaMainland(lat, lon) {
		return lat, lon
	}
	dLat, dLon := gcjDelta(lat, lon)
	// Exact two-step fixed-point inversion (~<0.5m accuracy)
	wLat, wLon := lat-dLat, lon-dLon
	dLat2, dLon2 := gcjDelta(wLat, wLon)
	return lat - dLat2, lon - dLon2
}
