package httpapi

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestGCJ02WGS84RoundTrip(t *testing.T) {
	// Chengdu Pidu District & Wuhan University coordinates
	cases := [][2]float64{
		{30.7825, 103.8962},
		{30.5364, 114.3643},
	}
	for _, c := range cases {
		gLat, gLon := wgs84ToGCJ02(c[0], c[1])
		if math.Abs(gLat-c[0]) < 1e-4 && math.Abs(gLon-c[1]) < 1e-4 {
			t.Fatalf("expected non-zero GCJ-02 offset in China for %v", c)
		}
		wLat, wLon := gcj02ToWGS84(gLat, gLon)
		if math.Abs(wLat-c[0]) > 1e-5 || math.Abs(wLon-c[1]) > 1e-5 {
			t.Fatalf("round-trip drift too large: got (%f,%f), want (%f,%f)", wLat, wLon, c[0], c[1])
		}
	}
	// Outside Mainland China stays unchanged
	oLat, oLon := wgs84ToGCJ02(45.4642, 9.1900)
	if oLat != 45.4642 || oLon != 9.1900 {
		t.Fatalf("expected overseas coords unchanged, got (%f,%f)", oLat, oLon)
	}
}

func TestMeteorMapsKeyAndAmapProxyFallback(t *testing.T) {
	var failAmap bool
	fakeAmap := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if failAmap {
			w.WriteHeader(http.StatusOK)
			_ = json.NewEncoder(w).Encode(map[string]any{"status": "0", "info": "INVALID_USER_KEY"})
			return
		}
		// Return Wuhan Wanda Plaza in GCJ-02
		gLat, gLon := wgs84ToGCJ02(30.5582, 114.3421)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "1",
			"pois": []map[string]any{
				{
					"name":     "万达广场(武汉楚河汉街店)",
					"cityname": "武汉市",
					"adname":   "武昌区",
					"address":  "水果湖街楚河汉街",
					"location": jsonNumberPair(gLon, gLat),
				},
			},
		})
	}))
	defer fakeAmap.Close()

	e := newEnv(t, true)
	e.register("owner@example.com")
	e.server.meteorMaps.baseURL = fakeAmap.URL
	e.server.meteorMaps.client = fakeAmap.Client()

	// 1. Initially unconfigured
	resp, out := e.do("GET", "/api/meteor/maps-key", nil)
	if resp.StatusCode != http.StatusOK || out["configured"] != false {
		t.Fatalf("initial maps-key = %d %v", resp.StatusCode, out)
	}

	// 2. Reject invalid short key
	resp, _ = e.do("PUT", "/api/meteor/maps-key", map[string]any{"key": "short"})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for short key, got %d", resp.StatusCode)
	}

	// 3. Save valid key, verify masked output (cleartext never echoed)
	rawKey := "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"
	resp, out = e.do("PUT", "/api/meteor/maps-key", map[string]any{"key": rawKey})
	if resp.StatusCode != http.StatusOK || out["configured"] != true || out["masked"] != "****o5p6" {
		t.Fatalf("put maps-key = %d %v", resp.StatusCode, out)
	}

	// 4. Search via Amap proxy converts GCJ-02 back to WGS-84
	resp, out = e.do("GET", "/api/meteor/places/search?q=万达广场&city=武汉", nil)
	if resp.StatusCode != http.StatusOK || out["source"] != "amap" {
		t.Fatalf("amap search = %d %v", resp.StatusCode, out)
	}
	results, _ := out["results"].([]any)
	if len(results) != 1 {
		t.Fatalf("expected 1 POI, got %v", results)
	}
	first, _ := results[0].(map[string]any)
	lat, _ := first["lat"].(float64)
	lon, _ := first["lon"].(float64)
	if math.Abs(lat-30.5582) > 1e-4 || math.Abs(lon-114.3421) > 1e-4 {
		t.Fatalf("expected WGS-84 converted coords ~(30.5582,114.3421), got (%f,%f)", lat, lon)
	}

	// 5. Delete key
	resp, out = e.do("DELETE", "/api/meteor/maps-key", nil)
	if resp.StatusCode != http.StatusOK || out["configured"] != false {
		t.Fatalf("delete maps-key = %d %v", resp.StatusCode, out)
	}
}

func jsonNumberPair(lon, lat float64) string {
	bLon, _ := json.Marshal(lon)
	bLat, _ := json.Marshal(lat)
	return string(bLon) + "," + string(bLat)
}

func TestSanitizeCalendarAgentResponse(t *testing.T) {
	in := meteorCalendarAgentInput{
		Text:         "把选中的归入毕业论文并顺延一天",
		SelectedDays: []string{"2026-12-22"},
		Tasks: []meteorCalendarTask{
			{Ref: "t1", Title: "整理文献", ReadOnly: false},
			{Ref: "t2", Title: "只读团队任务", ReadOnly: true},
		},
		WritableProjects: []meteorWritableProject{{Name: "毕业论文", Shared: false}},
		Categories:       []string{"科研", "工作"},
	}

	// Workflow strips read-only t2 and rejects unknown project
	res, err := sanitizeCalendarAgentResponse(meteorCalendarAgentResponse{
		Mode: "workflow",
		Operations: []meteorAgentOp{
			{Kind: "set_project", TargetRefs: []string{"t1", "t2"}, Project: "毕业论文"},
			{Kind: "set_project", TargetRefs: []string{"t1"}, Project: "未授权项目"},
			{Kind: "shift_days", TargetRefs: []string{"t1", "t2"}, ShiftDays: 1},
		},
	}, in)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(res.Operations) != 2 {
		t.Fatalf("expected 2 valid operations, got %+v", res.Operations)
	}
	for _, op := range res.Operations {
		if len(op.TargetRefs) != 1 || op.TargetRefs[0] != "t1" {
			t.Fatalf("expected read-only t2 stripped, got %+v", op.TargetRefs)
		}
	}

	// Create mode defaults Due to single selected day when omitted
	createRes, err := sanitizeCalendarAgentResponse(meteorCalendarAgentResponse{
		Mode:    "create",
		Creates: []meteorTask{{Title: "开组会", Project: "科研"}},
	}, in)
	if err != nil || len(createRes.Creates) != 1 || createRes.Creates[0].Due != "2026-12-22" {
		t.Fatalf("expected create defaulted to 2026-12-22, got %+v err=%v", createRes, err)
	}
}

func TestParseChineseCompoundLocation(t *testing.T) {
	c1 := parseChineseCompoundLocation("萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）")
	if c1.VenueName != "萍姐火锅·公路夜市(总店)" || c1.EmbeddedAddr != "四川省成都市成华区玉双路9号3栋1层" ||
		c1.City != "成都" || c1.District != "成华区" || c1.Road != "玉双路" {
		t.Fatalf("unexpected compound parse c1: %+v", c1)
	}

	c2 := parseChineseCompoundLocation("海底捞火锅(春熙路店)(成都市锦江区红星路三段1号)")
	if c2.VenueName != "海底捞火锅(春熙路店)" || c2.City != "成都" || c2.District != "锦江区" ||
		c2.Road != "红星路三段" || c2.RoadBase != "红星路" {
		t.Fatalf("unexpected compound parse c2: %+v", c2)
	}

	c3 := parseChineseCompoundLocation("武汉大学行政楼（武汉市洪山区珞南街道珞喻路152号）")
	if c3.VenueName != "武汉大学行政楼" || c3.City != "武汉" || c3.District != "洪山区" ||
		c3.Subdistrict != "珞南街道" || c3.Road != "珞喻路" {
		t.Fatalf("unexpected compound parse c3: %+v", c3)
	}

	// Branch suffix alone is NOT treated as an embedded address.
	c4 := parseChineseCompoundLocation("萍姐火锅·公路夜市(总店)")
	if c4.VenueName != "" || c4.EmbeddedAddr != "" {
		t.Fatalf("expected branch suffix not split as address, got %+v", c4)
	}
}

func TestMeteorBuiltInCompoundAddressFallbackAndCityGuard(t *testing.T) {
	var seenQueries []string
	fakePhoton := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("q")
		seenQueries = append(seenQueries, q)
		switch q {
		case "成都 萍姐火锅·公路夜市(总店)":
			// Simulate wrong-city chain store returned by Photon despite city word.
			_ = json.NewEncoder(w).Encode(map[string]any{
				"type": "FeatureCollection",
				"features": []map[string]any{
					{
						"geometry":   map[string]any{"type": "Point", "coordinates": []float64{120.681, 27.955}},
						"properties": map[string]any{"name": "萍姐火锅·公路夜市", "street": "泽汇路", "city": "温州市", "country": "中国"},
					},
				},
			})
		case "成都 玉双路":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"type": "FeatureCollection",
				"features": []map[string]any{
					{
						"geometry":   map[string]any{"type": "Point", "coordinates": []float64{104.096021, 30.656219}},
						"properties": map[string]any{"name": "玉双路", "street": "一环路东三段", "city": "成都市", "country": "中国"},
					},
					{
						"geometry":   map[string]any{"type": "Point", "coordinates": []float64{104.0981, 30.6572}},
						"properties": map[string]any{"name": "玉双路地铁站", "street": "玉双路", "city": "成都市", "country": "中国"},
					},
				},
			})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"type": "FeatureCollection", "features": []any{}})
		}
	}))
	defer fakePhoton.Close()

	e := newEnv(t, true)
	e.register("owner@example.com")
	// Point server maps geocoder at fakePhoton and enable maps.
	resp, _ := e.do("PUT", "/api/v1/settings/maps", map[string]any{
		"enabled":      true,
		"geocoder_url": fakePhoton.URL,
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("enable maps = %d", resp.StatusCode)
	}

	raw := "萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）"
	resp, out := e.do("GET", "/api/meteor/places/search?q="+url.QueryEscape(raw), nil)
	if resp.StatusCode != http.StatusOK || out["source"] != "builtin" {
		t.Fatalf("search = %d %v", resp.StatusCode, out)
	}
	results, _ := out["results"].([]any)
	if len(results) < 1 {
		t.Fatalf("expected fallback result, got %v (queries=%v)", results, seenQueries)
	}
	first, _ := results[0].(map[string]any)
	if first["name"] != "萍姐火锅·公路夜市(总店)" {
		t.Fatalf("expected clean venue name, got %v", first["name"])
	}
	if first["address"] != "四川省成都市成华区玉双路9号3栋1层" {
		t.Fatalf("expected full embedded address preserved, got %v", first["address"])
	}
	if first["approximate"] != true {
		t.Fatalf("expected approximate=true, got %v", first)
	}
	lat, _ := first["lat"].(float64)
	lon, _ := first["lon"].(float64)
	if math.Abs(lat-30.656219) > 1e-4 || math.Abs(lon-104.096021) > 1e-4 {
		t.Fatalf("expected Chengdu Yushuang Road coords (not Wenzhou!), got (%f,%f)", lat, lon)
	}
}

func TestMeteorAmapCompoundRetry(t *testing.T) {
	var seenKeywords []string
	fakeAmap := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		kw := r.URL.Query().Get("keywords")
		seenKeywords = append(seenKeywords, kw)
		if kw == "萍姐火锅·公路夜市(总店)" && r.URL.Query().Get("city") == "成都" {
			gLat, gLon := wgs84ToGCJ02(30.6565, 104.0968)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status": "1",
				"pois": []map[string]any{{
					"name":     "萍姐火锅·公路夜市(总店)",
					"cityname": "成都市",
					"adname":   "成华区",
					"address":  "玉双路9号3栋1层",
					"location": jsonNumberPair(gLon, gLat),
				}},
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "1", "pois": []any{}})
	}))
	defer fakeAmap.Close()

	e := newEnv(t, true)
	e.register("owner@example.com")
	e.server.meteorMaps.baseURL = fakeAmap.URL
	e.server.meteorMaps.client = fakeAmap.Client()
	resp, _ := e.do("PUT", "/api/meteor/maps-key", map[string]any{"key": "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("put maps-key = %d", resp.StatusCode)
	}

	raw := "萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）"
	resp, out := e.do("GET", "/api/meteor/places/search?q="+url.QueryEscape(raw), nil)
	if resp.StatusCode != http.StatusOK || out["source"] != "amap" {
		t.Fatalf("amap retry = %d %v (keywords=%v)", resp.StatusCode, out, seenKeywords)
	}
	results, _ := out["results"].([]any)
	if len(results) != 1 {
		t.Fatalf("expected 1 Amap POI on retry, got %v", results)
	}
	first, _ := results[0].(map[string]any)
	if first["approximate"] != nil {
		t.Fatalf("expected exact Amap POI without approximate flag, got %v", first)
	}
}
