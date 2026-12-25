package httpapi

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	locpkg "github.com/OpenTodoApp/opentodo/internal/location"
	"github.com/OpenTodoApp/opentodo/internal/maps"
	"github.com/OpenTodoApp/opentodo/internal/textutil"
)

// meteorPlaceResult extends maps.Result with an optional Approximate flag when
// built-in geocoding fell back to a street/district coordinate for a Chinese
// compound venue/address string.
type meteorPlaceResult struct {
	maps.Result
	Approximate bool `json:"approximate,omitempty"`
}

type chineseCompoundLocation struct {
	VenueName    string
	EmbeddedAddr string
	City         string // normalized without trailing "市"
	District     string
	Subdistrict  string
	Road         string
	RoadBase     string // road without trailing section like "三段" / "北段"
	Landmark     string // trailing non-road token after district
}

var (
	reAddrIndicators = regexp.MustCompile(`[省市区县路街道巷号栋层弄镇乡村]|大道|广场|小区|花园`)
	reCNProvince     = regexp.MustCompile(`^(?:[\p{Han}]{2,6}省|内蒙古自治区|广西壮族自治区|西藏自治区|宁夏回族自治区|新疆维吾尔自治区)`)
	reCNCity         = regexp.MustCompile(`^([\p{Han}]{2,6})市`)
	reCNDistrict     = regexp.MustCompile(`^([\p{Han}]{2,6}(?:新区|区|县|旗))`)
	reCNSubdistrict  = regexp.MustCompile(`^([\p{Han}]{1,8}(?:街道|镇|乡))`)
	reCNRoad         = regexp.MustCompile(`^([\p{Han}0-9]{1,12}(?:大道|东路|西路|南路|北路|中路|步行街|路|街|巷))([东西南北]?[一二三四五六七八九十\d]+段)?`)
	reCNDoorTail     = regexp.MustCompile(`(?:\d+号.*|[A-Za-z0-9]+栋.*|\d+层.*|附\d+号.*)$`)
)

var cnCityLatin = map[string][]string{
	"北京":  {"beijing"},
	"上海":  {"shanghai"},
	"天津":  {"tianjin"},
	"重庆":  {"chongqing"},
	"成都":  {"chengdu"},
	"武汉":  {"wuhan"},
	"广州":  {"guangzhou"},
	"深圳":  {"shenzhen"},
	"杭州":  {"hangzhou"},
	"南京":  {"nanjing"},
	"西安":  {"xi'an", "xian"},
	"长沙":  {"changsha"},
	"苏州":  {"suzhou"},
	"郑州":  {"zhengzhou"},
	"厦门":  {"xiamen"},
	"青岛":  {"qingdao"},
	"昆明":  {"kunming"},
	"合肥":  {"hefei"},
	"福州":  {"fuzhou"},
	"济南":  {"jinan"},
	"沈阳":  {"shenyang"},
	"大连":  {"dalian"},
	"哈尔滨": {"harbin"},
}

// splitTrailingParen extracts a trailing balanced (...) or （...） group while
// leaving earlier parenthetical suffixes like "(总店)" intact in the head.
func splitTrailingParen(s string) (head, inside string, ok bool) {
	runes := []rune(strings.TrimSpace(s))
	n := len(runes)
	if n < 6 {
		return "", "", false
	}
	last := runes[n-1]
	if last != ')' && last != '）' {
		return "", "", false
	}
	depth := 0
	for i := n - 1; i >= 0; i-- {
		switch runes[i] {
		case ')', '）':
			depth++
		case '(', '（':
			depth--
			if depth == 0 {
				return strings.TrimSpace(string(runes[:i])), strings.TrimSpace(string(runes[i+1 : n-1])), true
			}
		}
	}
	return "", "", false
}

func parseChineseCompoundLocation(raw string) chineseCompoundLocation {
	q := strings.TrimSpace(raw)
	if q == "" {
		return chineseCompoundLocation{}
	}
	var out chineseCompoundLocation
	addrSource := q
	if head, inside, ok := splitTrailingParen(q); ok {
		if head != "" && utf8.RuneCountInString(inside) >= 4 && reAddrIndicators.MatchString(inside) {
			out.VenueName = head
			out.EmbeddedAddr = inside
			addrSource = inside
		}
	}

	rest := strings.TrimSpace(addrSource)
	rest = strings.TrimSpace(reCNProvince.ReplaceAllString(rest, ""))
	if m := reCNCity.FindStringSubmatch(rest); len(m) == 2 {
		out.City = m[1]
		rest = strings.TrimSpace(rest[len(m[0]):])
	}
	if m := reCNDistrict.FindStringSubmatch(rest); len(m) == 2 {
		out.District = m[1]
		rest = strings.TrimSpace(rest[len(m[0]):])
	}
	if m := reCNSubdistrict.FindStringSubmatch(rest); len(m) == 2 {
		out.Subdistrict = m[1]
		rest = strings.TrimSpace(rest[len(m[0]):])
	}
	if m := reCNRoad.FindStringSubmatch(rest); len(m) >= 2 {
		out.RoadBase = m[1]
		out.Road = m[1] + m[2]
	} else if (out.City != "" || out.District != "") && rest != "" {
		cleaned := strings.TrimSpace(reCNDoorTail.ReplaceAllString(rest, ""))
		if runes := utf8.RuneCountInString(cleaned); runes >= 2 && runes <= 18 {
			out.Landmark = cleaned
		}
	}
	return out
}

func wrapPlaceResults(results []maps.Result) []meteorPlaceResult {
	out := make([]meteorPlaceResult, 0, len(results))
	for _, r := range results {
		out = append(out, meteorPlaceResult{Result: r})
	}
	return out
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func normalizeCityName(city string) string {
	return strings.TrimSuffix(strings.TrimSpace(city), "市")
}

func matchesExplicitCity(r maps.Result, explicitCity string) bool {
	c := normalizeCityName(explicitCity)
	if c == "" {
		return true
	}
	hay := r.Name + " " + r.Address
	if strings.Contains(hay, c) {
		return true
	}
	lower := strings.ToLower(hay)
	for _, latin := range cnCityLatin[c] {
		if strings.Contains(lower, latin) {
			return true
		}
	}
	return false
}

func filterCityHits(hits []maps.Result, explicitCity string) []maps.Result {
	if normalizeCityName(explicitCity) == "" {
		return hits
	}
	filtered := make([]maps.Result, 0, len(hits))
	for _, h := range hits {
		if matchesExplicitCity(h, explicitCity) {
			filtered = append(filtered, h)
		}
	}
	return filtered
}

func dedupPlaceResults(base []meteorPlaceResult, extra []maps.Result, limit int) []meteorPlaceResult {
	seen := make(map[string]bool, len(base))
	for _, it := range base {
		seen[fmt.Sprintf("%.4f,%.4f", it.Lat, it.Lon)] = true
	}
	for _, it := range extra {
		if len(base) >= limit {
			break
		}
		k := fmt.Sprintf("%.4f,%.4f", it.Lat, it.Lon)
		if seen[k] {
			continue
		}
		seen[k] = true
		base = append(base, meteorPlaceResult{Result: it})
	}
	return base
}

type fallbackAttempt struct {
	query       string
	approximate bool
}

// fallbackBuiltInPlaces runs a bounded progressive fallback against the
// built-in Photon geocoder when a Chinese compound venue or full street address
// returns zero hits on the primary query.
func (s *Server) fallbackBuiltInPlaces(
	ctx context.Context,
	rawQ, cityHint, lang string,
	limit int,
	biasLat, biasLon *float64,
) ([]meteorPlaceResult, error) {
	parsed := parseChineseCompoundLocation(rawQ)
	explicitCity := normalizeCityName(parsed.City)
	hintCity := normalizeCityName(cityHint)
	effectiveCity := firstNonEmpty(explicitCity, hintCity)
	if explicitCity != "" && hintCity != "" && explicitCity != hintCity {
		biasLat, biasLon = nil, nil
	}

	var attempts []fallbackAttempt
	seenQ := map[string]bool{strings.TrimSpace(rawQ): true}
	addAttempt := func(q string, approx bool) {
		q = strings.TrimSpace(q)
		if q == "" || seenQ[q] || utf8.RuneCountInString(q) > maps.MaxQuery {
			return
		}
		seenQ[q] = true
		attempts = append(attempts, fallbackAttempt{query: q, approximate: approx})
	}

	if parsed.VenueName != "" && effectiveCity != "" {
		addAttempt(effectiveCity+" "+parsed.VenueName, false)
	}
	if parsed.Landmark != "" {
		if effectiveCity != "" {
			addAttempt(effectiveCity+" "+parsed.Landmark, true)
		} else {
			addAttempt(parsed.Landmark, true)
		}
	}
	if parsed.Road != "" {
		if effectiveCity != "" {
			addAttempt(effectiveCity+" "+parsed.Road, true)
		} else {
			addAttempt(parsed.Road, true)
		}
	}
	if parsed.RoadBase != "" && parsed.RoadBase != parsed.Road {
		if effectiveCity != "" {
			addAttempt(effectiveCity+" "+parsed.RoadBase, true)
		} else {
			addAttempt(parsed.RoadBase, true)
		}
	}
	if parsed.Subdistrict != "" {
		if effectiveCity != "" {
			addAttempt(effectiveCity+" "+parsed.Subdistrict, true)
		} else {
			addAttempt(parsed.Subdistrict, true)
		}
	}
	if parsed.District != "" {
		if effectiveCity != "" {
			addAttempt(effectiveCity+"市 "+parsed.District, true)
		} else {
			addAttempt(parsed.District, true)
		}
	}
	if parsed.VenueName != "" && explicitCity == "" {
		addAttempt(parsed.VenueName, false)
	}
	if len(attempts) > 4 {
		attempts = attempts[:4]
	}

	var lastErr error
	for _, att := range attempts {
		hits, err := s.maps.SearchWithBias(ctx, att.query, lang, limit, biasLat, biasLon)
		if err != nil {
			lastErr = err
			continue
		}
		hits = filterCityHits(hits, explicitCity)
		if len(hits) == 0 {
			continue
		}
		if !att.approximate {
			out := wrapPlaceResults(hits)
			if parsed.EmbeddedAddr != "" && len(out) > 0 {
				out[0].Address = textutil.TruncateRunes(parsed.EmbeddedAddr, locpkg.MaxAddress, "")
			}
			return out, nil
		}
		// Synthesize the primary candidate preserving the clean venue name and full address.
		best := hits[0]
		synthName := firstNonEmpty(parsed.VenueName, rawQ)
		synthAddr := firstNonEmpty(parsed.EmbeddedAddr, best.Address)
		primary := meteorPlaceResult{
			Result: maps.Result{
				Name:    textutil.TruncateRunes(synthName, locpkg.MaxName, ""),
				Address: textutil.TruncateRunes(synthAddr, locpkg.MaxAddress, ""),
				Lat:     best.Lat,
				Lon:     best.Lon,
			},
			Approximate: true,
		}
		out := []meteorPlaceResult{primary}
		out = dedupPlaceResults(out, hits[1:], limit)
		return out, nil
	}
	return []meteorPlaceResult{}, lastErr
}
