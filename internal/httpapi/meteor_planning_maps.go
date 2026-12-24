package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/OpenTodoApp/opentodo/internal/auth"
	locpkg "github.com/OpenTodoApp/opentodo/internal/location"
	"github.com/OpenTodoApp/opentodo/internal/maps"
)

type planningPoint struct {
	Lat *float64 `json:"lat"`
	Lon *float64 `json:"lon"`
}

func (p planningPoint) gcj() string {
	if p.Lat == nil || p.Lon == nil || !locpkg.ValidLat(*p.Lat) || !locpkg.ValidLon(*p.Lon) {
		return ""
	}
	lat, lon := wgs84ToGCJ02(*p.Lat, *p.Lon)
	return fmt.Sprintf("%.6f,%.6f", lon, lat)
}

// Read-only advisory endpoints share the same privacy gate, even for cached
// weather. No raw error from an upstream carrying a key is logged or relayed.
func (s *Server) planningProvider(w http.ResponseWriter, r *http.Request) (maps.AmapPlanner, bool) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	uid := userFrom(ctx).ID
	var none maps.AmapPlanner
	if sessionFrom(ctx) == nil && tokenFrom(ctx).Scope != auth.ScopeApp {
		writeError(w, 403, "session_required", "sign in to plan travel")
		return none, false
	}
	encrypted, err := s.keys().Enabled(ctx, uid)
	if err != nil {
		s.internal(w, err)
		return none, false
	}
	if encrypted {
		writeError(w, 409, "encryption_enabled", "use local planning on encrypted accounts")
		return none, false
	}
	prefs, err := s.sync.Get(ctx, uid, "user_prefs", "me")
	if err != nil {
		s.internal(w, err)
		return none, false
	}
	if idOf(prefs["maps"]) == "off" || s.maps == nil || !s.mapRoutes.Available(ctx) {
		writeError(w, 409, "maps_disabled", "maps are disabled")
		return none, false
	}
	m := s.meteorMaps
	if !m.limit.allow(uid) {
		refuseLimited(w, m.limit, uid, "map request limit reached")
		return none, false
	}
	key, err := m.readKey(uid)
	if err != nil || key == "" {
		writeError(w, 409, "maps_key_required", "personal map service is not configured")
		return none, false
	}
	return maps.AmapPlanner{Client: m.client, BaseURL: m.baseURL, Key: key}, true
}

func planningUnavailable(w http.ResponseWriter) {
	writeError(w, http.StatusBadGateway, "maps_unavailable", "could not verify the planning result")
}

func (s *Server) handleMeteorPlanningResolve(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Query string `json:"query"`
	}
	if err := readJSONLimit(r, &in, 2048); err != nil {
		badBody(w, err)
		return
	}
	q := strings.TrimSpace(in.Query)
	if q == "" || utf8.RuneCountInString(q) > maps.MaxQuery || strings.ContainsAny(q, "\r\n\t") {
		writeError(w, 400, "invalid_input", "one place name or address is required")
		return
	}
	p, ok := s.planningProvider(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()
	results, err := s.meteorMaps.searchAmap(ctx, p.Key, q, "", 5, nil, nil)
	if err != nil {
		planningUnavailable(w)
		return
	}
	if len(results) > 5 {
		results = results[:5]
	}
	for _, res := range results {
		if strings.Contains(res.Name, p.Key) || strings.Contains(res.Address, p.Key) {
			planningUnavailable(w)
			return
		}
	}
	writeJSON(w, 200, map[string]any{"source": "amap", "results": results})
}

func (s *Server) handleMeteorWeather(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Destination planningPoint `json:"destination"`
		Date        string        `json:"date"`
	}
	if err := readJSONLimit(r, &in, 1024); err != nil {
		badBody(w, err)
		return
	}
	destination := in.Destination.gcj()
	if _, err := time.Parse(time.DateOnly, in.Date); err != nil || destination == "" {
		writeError(w, 400, "invalid_input", "valid destination and local date required")
		return
	}
	p, ok := s.planningProvider(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()
	weather, err := s.meteorMaps.forecasts.Weather(ctx, p, userFrom(ctx).ID, destination, in.Date, s.now())
	if errors.Is(err, maps.ErrOutsideForecast) {
		writeError(w, 422, "outside_forecast", "date outside current forecast")
		return
	}
	if err != nil {
		planningUnavailable(w)
		return
	}
	writeJSON(w, 200, weather)
}

func (s *Server) handleMeteorRoute(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Origin      planningPoint `json:"origin"`
		Destination planningPoint `json:"destination"`
		Mode        string        `json:"mode"`
	}
	if err := readJSONLimit(r, &in, 1024); err != nil {
		badBody(w, err)
		return
	}
	origin, destination := in.Origin.gcj(), in.Destination.gcj()
	if origin == "" || destination == "" || origin == destination || (in.Mode != "walking" && in.Mode != "driving") {
		writeError(w, 400, "invalid_input", "two different points and a travel mode required")
		return
	}
	p, ok := s.planningProvider(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()
	minutes, err := p.RouteMinutes(ctx, origin, destination, in.Mode)
	if err != nil {
		planningUnavailable(w)
		return
	}
	writeJSON(w, 200, map[string]any{"source": "amap", "mode": in.Mode, "minutes": minutes, "checkedAt": s.now().UTC().Format(time.RFC3339)})
}
