package httpapi

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Transport controls are app metadata. Clear the entire embedded struct before
// marshalling a model message, even on a retry.
type meteorControls struct {
	ResultVersion   int    `json:"resultVersion,omitempty"`
	Mode            string `json:"mode,omitempty"`
	OperationID     string `json:"operationId,omitempty"`
	ShareMemory     bool   `json:"shareMemory,omitempty"`
	ShareCandidates bool   `json:"shareCandidates,omitempty"`
	ShareLocation   bool   `json:"shareLocation,omitempty"`
	ShareNotes      bool   `json:"shareNotes,omitempty"`
	SelectedOnly    bool   `json:"selectedOnly,omitempty"`
	SourceProvided  bool   `json:"sourceProvided,omitempty"`
}

var meteorOperationID = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,96}$`)

func (c meteorControls) valid() bool {
	if c.OperationID != "" && !meteorOperationID.MatchString(c.OperationID) {
		return false
	}
	switch c.ResultVersion {
	case 0, 1:
		return c.Mode == "" && !c.ShareMemory && !c.ShareCandidates && !c.ShareLocation && !c.ShareNotes && !c.SelectedOnly && !c.SourceProvided
	case 2:
		return c.Mode == "quick" || c.Mode == "check" || c.Mode == "plan"
	}
	return false
}

func (c meteorControls) limit() int {
	if c.ResultVersion == 2 && c.Mode == "plan" {
		return 12
	}
	return 5
}

func meteorCandidateRef(ref string, limit int) bool {
	n, err := strconv.Atoi(strings.TrimPrefix(ref, "c"))
	return err == nil && n >= 1 && n <= limit && ref == "c"+strconv.Itoa(n)
}

func validMeteorDuration(n int) bool { return n >= 0 && n <= 7*24*60 }
func validMeteorPlanFields(duration, priority int, refs []string) bool {
	return validMeteorDuration(duration) && priority >= 0 && priority <= 4 && len(refs) <= 12
}

func knownMeteorRefs(refs []string, allowed map[string]bool, self string) []string {
	var out []string
	for _, ref := range refs {
		if ref != self && allowed[ref] && !slices.Contains(out, ref) {
			out = append(out, ref)
		}
	}
	return out
}

func (in *meteorInput) restrict() {
	in.ScheduleHints = in.allowedHints(in.ScheduleHints)
	if in.ResultVersion != 2 {
		return
	}
	allow := in.ShareCandidates && in.Mode != "quick"
	if !allow {
		in.Candidates = nil
	}
	if !allow || in.SelectedOnly || in.Mode == "plan" {
		in.Projects = nil
		in.PersonalProjects = nil
		in.LocationContext = nil
		in.AutoClassify = false
	}
	if !in.AutoLocation {
		in.ShareLocation = false
	}
	if !in.ShareLocation {
		in.LocationContext = nil
	}
	if in.Mode == "quick" {
		in.DefaultMinutes = nil
		in.DefaultUrgent = false
	}
	if in.Instruction == "" {
		in.CurrentDrafts = nil
	}
	if len(in.CurrentDrafts) == 0 || in.Mode != "plan" || !allow || !in.ShareLocation || !in.ShareNotes || in.SelectedOnly {
		in.History = nil
	} else if len(in.History) > 4 {
		in.History = in.History[len(in.History)-4:]
	}
	for i := range in.CurrentDrafts {
		if !allow || !in.ShareNotes {
			in.CurrentDrafts[i].Notes = ""
		}
		if !allow || in.SelectedOnly {
			in.CurrentDrafts[i].Project = ""
		}
	}
	allowed := make(map[string]bool, len(in.Candidates))
	for _, c := range in.Candidates {
		allowed[c.Ref] = true
	}
	for i := range in.Candidates {
		c := &in.Candidates[i]
		if (c.FixedDate || c.Recurring) && in.Mode == "plan" {
			c.ReadOnly = true
		}
		if in.SelectedOnly || in.Mode == "plan" {
			c.Category = ""
		}
		if !in.ShareLocation {
			c.Location = ""
		}
		if !in.ShareNotes {
			c.Notes = ""
		}
		c.BlockedByRefs = knownMeteorRefs(c.BlockedByRefs, allowed, c.Ref)
	}
}

func (in meteorCalendarAgentInput) validPlanningWindow() bool {
	if len(in.SelectedDays) > 7 {
		return false
	}
	first, last := in.ViewFrom, in.ViewTo
	if (first == "") != (last == "") {
		return false
	}
	if first == "" {
		if len(in.SelectedDays) == 0 {
			return true
		}
		first, last = slices.Min(in.SelectedDays), slices.Max(in.SelectedDays)
	}
	start, err := time.Parse(time.DateOnly, first)
	if err != nil || first > last || last > start.AddDate(0, 0, 6).Format(time.DateOnly) {
		return false
	}
	return !slices.ContainsFunc(in.SelectedDays, func(day string) bool { return day < first || day > last })
}

func (in *meteorCalendarAgentInput) restrict() {
	in.ScheduleHints = in.allowedHints(in.ScheduleHints)
	if in.ResultVersion != 2 {
		return
	}
	allow := in.ShareCandidates && in.Mode != "quick"
	if !allow {
		in.Tasks = nil
		in.ViewFrom = ""
		in.ViewTo = ""
	}
	if !allow || in.SelectedOnly || in.Mode == "plan" {
		in.WritableProjects = nil
		in.Categories = nil
		in.LocationContext = nil
	}
	if !in.AutoLocation {
		in.ShareLocation = false
	}
	if !in.ShareLocation {
		in.LocationContext = nil
	}
	allowed := make(map[string]bool, len(in.Tasks))
	for _, c := range in.Tasks {
		allowed[c.Ref] = true
	}
	for i := range in.Tasks {
		c := &in.Tasks[i]
		if in.Mode == "plan" && (c.FixedDate || c.Recurring || c.Recurrence != "") {
			c.ReadOnly = true
		}
		if in.SelectedOnly || in.Mode == "plan" {
			c.Project, c.Category = "", ""
		}
		if !in.ShareLocation {
			c.Location = ""
		}
		if !in.ShareNotes {
			c.Notes = ""
		}
		c.BlockedByRefs = knownMeteorRefs(c.BlockedByRefs, allowed, c.Ref)
	}
}

func meteorActions(raw []string, reason string) []string {
	var out []string
	for _, a := range raw {
		switch a {
		case "attach", "paste", "choose_source", "text_only", "reply":
			if !slices.Contains(out, a) {
				out = append(out, a)
			}
		}
	}
	// Only the model can identify a missing source. Offer the same safe
	// continuation choices even if it supplied just a generic reply button.
	if reason == "missing_source" && len(out) > 0 {
		return []string{"attach", "paste", "choose_source", "text_only"}
	}
	return out
}

func meteorQuickReplies(raw []string) []string {
	var replies []string
	for _, v := range raw {
		q := trimRunes(v, 32)
		if q != "" && !slices.Contains(replies, q) {
			replies = append(replies, q)
		}
		if len(replies) == 4 {
			break
		}
	}
	return replies
}
