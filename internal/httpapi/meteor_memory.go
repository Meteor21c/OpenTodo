package httpapi

import "time"

// Typed preferences are optional client-selected hints. Never fold a user's
// memory document, custom labels, evidence or sync identifiers into a prompt.
type meteorScheduleHint struct {
	Kind     string `json:"kind"`
	Activity string `json:"activity,omitempty"`
	Minutes  *int   `json:"minutes,omitempty"`
	Start    string `json:"start,omitempty"`
	End      string `json:"end,omitempty"`
	Period   string `json:"period,omitempty"`
}

func (h meteorScheduleHint) valid() bool {
	switch h.Activity {
	case "", "备课", "上课", "会议", "运动", "自习", "阅读", "复习", "写作":
	default:
		return false
	}
	if h.Kind == "hours" || h.Kind == "break" {
		a, err := time.Parse("15:04", h.Start)
		b, err2 := time.Parse("15:04", h.End)
		return h.Activity == "" && h.Minutes == nil && h.Period == "" && err == nil && err2 == nil && len(h.Start) == 5 && len(h.End) == 5 && a.Before(b)
	}
	if h.Start != "" || h.End != "" {
		return false
	}
	if h.Kind == "prefer" {
		return h.Minutes == nil && (h.Period == "morning" || h.Period == "afternoon" || h.Period == "evening")
	}
	if h.Period != "" || h.Minutes == nil {
		return false
	}
	n := *h.Minutes
	switch h.Kind {
	case "duration":
		return n >= 5 && n <= 720
	case "reminder":
		return n >= 0 && n <= 1440
	case "buffer":
		return h.Activity == "" && n >= 0 && n <= 180
	}
	return false
}

func (c meteorControls) allowedHints(hints []meteorScheduleHint) []meteorScheduleHint {
	if c.ResultVersion != 2 || c.Mode != "plan" || !c.ShareCandidates || !c.ShareMemory || c.SelectedOnly {
		return nil
	}
	out := make([]meteorScheduleHint, 0, 3)
	for _, h := range hints {
		if h.valid() {
			out = append(out, h)
		}
		if len(out) == 3 {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func meteorHintPrompt(hints []meteorScheduleHint) string {
	if len(hints) == 0 {
		return ""
	}
	return "\nscheduleHints 仅为用户允许参考的个人偏好，限匹配活动。duration 为默认时长，reminder 为提前提醒，buffer 为额外通勤预留，单位分钟。hours 为工作时段，break 为休息时段，prefer 为偏好时段。以本次明确要求、实际日程、例外和固定时间为准，不得据此添加无关事项。\n"
}
