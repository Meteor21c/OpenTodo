package httpapi

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Desktop and regular returns share the one URI registered with Meteor API.
// The marker chooses a handler, never authorizes a request. The remaining
// state still has 232 random bits.
const meteorDesktopPrefix = "dt1_"

type meteorDesktopReturn struct {
	port          uint16
	code, receipt string
}

func (s *Server) meteorReturn(regular http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		// This is a browser navigation. Bearer credentials must neither
		// select a calendar session nor consume a pending browser response.
		if r.Header.Get("Authorization") != "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}
		q, err := url.ParseQuery(r.URL.RawQuery)
		state := q.Get("state")
		if !strings.HasPrefix(state, meteorDesktopPrefix) {
			regular.ServeHTTP(w, r)
			return
		}
		// Browser cookies, including a different signed-in calendar account,
		// cannot select the account that will ultimately own this grant.
		code := q.Get("code")
		denied := len(q["error"]) == 1 && q.Get("error") == "access_denied"
		if r.Method == http.MethodGet && err == nil && len(q) == 2 && len(q["state"]) == 1 &&
			meteorProof(state) && (denied || len(q["code"]) == 1 && meteorProof(code)) {
			if target := s.stageMeteorDesktop(state, code); target != "" {
				// No code, user identifier or token leaves the calendar server.
				w.Header().Set("Location", target)
				w.WriteHeader(http.StatusSeeOther)
				return
			}
		}
		http.Error(w, "这次登录已过期或已完成。请回到流星日程查看连接状态，或重新登录。", http.StatusBadRequest)
	}
}

// The pending set is capped at 1024 and the matching state is unguessable.
// Use a single source of truth for expiry, supersession and disconnection.
func (s *Server) stageMeteorDesktop(state, code string) string {
	m, now := s.meteorLinks, s.now()
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, a := range m.pending {
		d := a.desktop
		if d == nil || a.state != state || a.exchanged || d.receipt != "" || !now.Before(a.until) {
			continue
		}
		d.code, d.receipt = code, meteorRandom()
		if deadline := now.Add(2 * time.Minute); deadline.Before(a.until) {
			a.until = deadline
		}
		return "http://127.0.0.1:" + strconv.Itoa(int(d.port)) + "/meteor/return?state=" + state + "&receipt=" + d.receipt
	}
	return ""
}

func (s *Server) finishMeteorDesktop(w http.ResponseWriter, r *http.Request) {
	var in struct {
		State   string `json:"state"`
		Receipt string `json:"receipt"`
		Cancel  bool   `json:"cancel"`
	}
	if !s.meteorAction(w, r, &in) {
		return
	}
	ctx, m := r.Context(), s.meteorLinks
	uid := userFrom(ctx).ID
	m.mu.Lock()
	a := m.pending[uid]
	if a == nil || a.desktop == nil || a.exchanged || a.state != in.State ||
		a.session != sessionFrom(ctx).TokenHash || !s.now().Before(a.until) ||
		(in.Cancel && in.Receipt != "") || (!in.Cancel && (!meteorProof(in.Receipt) || a.desktop.receipt != in.Receipt)) {
		m.mu.Unlock()
		writeError(w, 409, "conflict", "start desktop authorization again")
		return
	}
	a.exchanged = true
	code := a.desktop.code
	a.desktop.code, a.desktop.receipt = "", ""
	m.mu.Unlock()
	if in.Cancel {
		code = ""
	}
	writeJSON(w, 200, map[string]string{"result": s.exchangeMeteorLogin(ctx, uid, a, code)})
}
