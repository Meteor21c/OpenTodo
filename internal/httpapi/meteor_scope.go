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
		return c.Mode == "" && !c.ShareCandidates && !c.ShareLocation && !c.ShareNotes && !c.SelectedOnly && !c.SourceProvided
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

var (
	meteorSourceRequest  = regexp.MustCompile(`(?:按|照着|参照|按照|根据|识别|提取|导入|录入|整理|读取|看下|看看|处理|对照).{0,16}(?:这张|这个|上面|下面|附件|原来|原有|原始|发的|给的|图中|图里|图片|截图|课表|课程表|时间表)|(?:这张|这份|该|原|附件中?的?|图中|图里).{0,8}(?:课表|课程表|图片|截图|时间表|通知|表格).{0,12}(?:录入|识别|导入|调整|改到|调到|变到|提取|整理)`)
	meteorSourceName     = regexp.MustCompile(`课表|课程表|时间表|截图|图片|图上|图里|图中|附件|照片|这张图|这份表|原表|如图|下图|附图`)
	meteorBareSource     = regexp.MustCompile(`^(?:这[份张个])?(?:课表|课程表|截图|附件|图片)[。！!？?]?$|如图|下图|附图|图[上中里]`)
	meteorSourceComplete = regexp.MustCompile(`\d{1,2}\s*[:：时点]\s*\d{0,2}|[一二三四五六七八九十两]{1,3}点(?:半|整|[一二三四五六七八九十]+分)?|提醒我.{0,10}(?:发|带|给|交|拍|看|上传|下载|打印|制作|整理|读)|(?:发|拍|带|传|交|打印|制作|下载|查收)(?:一下|一张|这张|那张|我的)?(?:课表|截图|图片|照片|附件)`)
)

// Defense in depth for v2 clients. Only intercept high-confidence requests for
// missing source material. Never block an explicit text-only override, pasted
// source, a supplied table, a refinement or an ordinary reminder about a photo.
func (c meteorControls) needsSource(text string, hasMaterial bool) bool {
	if c.ResultVersion != 2 || hasMaterial || c.SourceProvided || !meteorSourceName.MatchString(text) {
		return false
	}
	return (meteorSourceRequest.MatchString(text) || meteorBareSource.MatchString(text)) && !meteorSourceComplete.MatchString(text)
}

func meteorSourceQuestion(text string) (string, []string) {
	question := "还没收到要识别的材料。请补一张图片或粘贴原文，我会保留你的要求。"
	if strings.Contains(text, "课表") || strings.Contains(text, "课程表") {
		question = "还没收到课表。请补一张课表和节次时间表，或粘贴课程与时间。调课说明已保留。"
	}
	return question, []string{"attach", "paste", "choose_source", "text_only"}
}

func meteorActions(raw []string) []string {
	var out []string
	for _, a := range raw {
		switch a {
		case "attach", "paste", "choose_source", "text_only", "reply":
			if !slices.Contains(out, a) {
				out = append(out, a)
			}
		}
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
