package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	egress "github.com/OpenTodoApp/opentodo/internal/outbound"
)

const (
	meteorIssuer   = "https://api.meteor21c.fun"
	meteorClientID = "meteor-todo"
	meteorScope    = "todo.chat"
	meteorCallback = "/api/meteor/connection/callback"
)

type meteorIssuerClient struct {
	issuer, redirect string
	http             *http.Client
	preview          bool
}

func localMeteorOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.User != nil {
		return false
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	return err == nil && port > 0 && origin == "http://127.0.0.1:"+strconv.FormatUint(port, 10)
}

// No user-supplied endpoints or Host headers. A test issuer can only be
// paired with another numeric loopback origin, on a different port.
func meteorRegistration(issuer, origin string) *meteorIssuerClient {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || origin != u.Scheme+"://"+u.Host || issuer == origin {
		return nil
	}
	p := &meteorIssuerClient{issuer: issuer, redirect: origin + meteorCallback}
	switch {
	case issuer == meteorIssuer && u.Scheme == "https":
		p.http = egress.NewClient(&egress.Dialer{}, meteorModelTimeout)
	case localMeteorOrigin(issuer) && localMeteorOrigin(origin):
		p.preview = true
		p.http = &http.Client{Transport: egress.OperatorTransport(), Timeout: meteorModelTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	default:
		return nil
	}
	return p
}

func (p *meteorIssuerClient) authorize(a *meteorAttempt) string {
	digest := sha256.Sum256([]byte(a.verifier))
	q := url.Values{
		"client_id": {meteorClientID}, "redirect_uri": {p.redirect}, "scope": {meteorScope}, "response_type": {"code"},
		"state": {a.state}, "code_challenge_method": {"S256"}, "code_challenge": {base64.RawURLEncoding.EncodeToString(digest[:])},
	}
	return p.issuer + "/oauth/todo/authorize?" + q.Encode()
}

// Deliberately discard all issuer diagnostics and never include the URL,
// headers or response text in errors, ordinary application logs or history.
func (p *meteorIssuerClient) request(ctx context.Context, action string, form url.Values, bearer string, out any) int {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var body io.Reader
	method := http.MethodGet
	if form != nil {
		body = strings.NewReader(form.Encode())
		method = http.MethodPost
	}
	req, err := http.NewRequestWithContext(ctx, method, p.issuer+"/api/v1/todo/oauth/"+action, body)
	if err != nil {
		return 0
	}
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	req.Header.Set("Accept", "application/json")
	res, err := p.http.Do(req)
	if err != nil {
		return 0
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusOK && out != nil {
		raw, err := readLimited(res.Body, 8192)
		if err != nil || json.Unmarshal(raw, out) != nil {
			return 0
		}
	}
	return res.StatusCode
}

func (p *meteorIssuerClient) exchange(ctx context.Context, a *meteorAttempt, code string, now time.Time) (*meteorGrant, error) {
	var data struct {
		Token        string `json:"access_token"`
		Type         string `json:"token_type"`
		Scope        string `json:"scope"`
		ExpiresIn    int64  `json:"expires_in"`
		GroupID      int64  `json:"group_id"`
		Model, Group string
		Limits       json.RawMessage `json:"limits"`
	}
	form := url.Values{"grant_type": {"authorization_code"}, "client_id": {meteorClientID}, "redirect_uri": {p.redirect}, "code_verifier": {a.verifier}, "code": {code}}
	if p.request(ctx, "token", form, "", &data) != 200 || !strings.HasPrefix(data.Token, "mtodo_") || !meteorProof(strings.TrimPrefix(data.Token, "mtodo_")) {
		return nil, errMeteorGrant
	}
	if data.Type != "Bearer" || data.Scope != meteorScope || data.ExpiresIn < 1 || data.ExpiresIn > 90*86400 || data.GroupID <= 0 || !meteorString(data.Group, 200) || !meteorString(data.Model, 160) ||
		strings.ContainsAny(data.Group+data.Model, "\r\n\x00") || strings.Contains(data.Group+data.Model, data.Token) {
		p.revoke(ctx, data.Token)
		return nil, errMeteorGrant
	}
	return &meteorGrant{ID: meteorRandom(), Token: data.Token, Model: data.Model, Group: data.Group, GroupID: data.GroupID, Spending: meteorSpendingAt(data.Limits, now), Expires: now.Add(time.Duration(data.ExpiresIn) * time.Second)}, nil
}

func (p *meteorIssuerClient) revoke(ctx context.Context, token string) bool {
	return p.request(ctx, "revoke", url.Values{"token": {token}}, "", nil) == http.StatusOK
}

func (p *meteorIssuerClient) check(ctx context.Context, g *meteorGrant, now time.Time) (int, *meteorSpending) {
	var res struct {
		GroupID int64 `json:"group_id"`
		Model   string
		Limits  json.RawMessage `json:"limits"`
	}
	status := p.request(ctx, "status", nil, g.Token, &res)
	if status == 200 && (res.GroupID != g.GroupID || res.Model != g.Model) {
		return http.StatusUnauthorized, nil
	}
	return status, meteorSpendingAt(res.Limits, now)
}
