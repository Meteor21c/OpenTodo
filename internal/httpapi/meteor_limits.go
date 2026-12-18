package httpapi

import (
	"encoding/json"
	"slices"
	"time"
)

// This is a point-in-time read of the selected key's USD spending caps, not
// the account balance or the calendar's assistant token allowance.
type meteorSpending struct {
	CheckedAt time.Time     `json:"checkedAt"`
	Limits    []meteorLimit `json:"limits"`
}

type meteorLimit struct {
	Period  string     `json:"period"`
	Limit   float64    `json:"limit"`
	Used    float64    `json:"used"`
	ResetAt *time.Time `json:"resetAt,omitempty"`
}

// Ignore unsupported metadata without breaking the underlying grant. Omitted
// means unknown (older issuer or consent); an explicit [] means no key cap.
// Reconstruct from an allowlist so no other provider fields reach the UI.
func meteorSpendingAt(raw json.RawMessage, now time.Time) *meteorSpending {
	var rows []struct {
		Period  string     `json:"period"`
		Limit   float64    `json:"limit"`
		Used    *float64   `json:"used"`
		ResetAt *time.Time `json:"resetAt"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &rows) != nil || rows == nil || len(rows) > 4 {
		return nil
	}
	out := &meteorSpending{CheckedAt: now.UTC(), Limits: []meteorLimit{}}
	for _, row := range rows {
		switch row.Period {
		case "total":
			if row.ResetAt != nil {
				return nil
			}
		case "5h", "1d", "7d":
		default:
			return nil
		}
		if row.Limit <= 0 || row.Used == nil || *row.Used < 0 ||
			slices.ContainsFunc(out.Limits, func(prev meteorLimit) bool { return prev.Period == row.Period }) {
			return nil
		}
		out.Limits = append(out.Limits, meteorLimit{row.Period, row.Limit, *row.Used, row.ResetAt})
	}
	return out
}

// Network requests run without the lock. A late check must not update a
// replacement, restore a disconnected grant or overwrite a newer observation.
func (m *meteorConnections) applyCheck(uid string, checked *meteorGrant, spending *meteorSpending, now time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	rec, err := m.vault.read(uid)
	if err != nil {
		return err
	}
	g := rec.Current
	if g == nil || g.ID != checked.ID || g.Invalid != checked.Invalid || !now.Before(g.Expires) {
		return errMeteorGrant
	}
	// Rotate the local revision on recovery so a late 401 from the
	// previous attempt cannot suspend the newly checked connection.
	if g.Invalid {
		g.Invalid = false
		g.ID = meteorRandom()
	} else if spending == nil || (g.Spending != nil && !spending.CheckedAt.After(g.Spending.CheckedAt)) {
		return nil
	}
	g.Spending = spending
	return m.vault.write(uid, rec)
}
