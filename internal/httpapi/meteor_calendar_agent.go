package httpapi

import (
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/OpenTodoApp/opentodo/internal/assistant"
	"github.com/OpenTodoApp/opentodo/internal/auth"
)

type meteorCalendarTask struct {
	FixedDate       bool     `json:"fixedDate,omitempty"`
	DurationMinutes int      `json:"durationMinutes,omitempty"`
	Priority        int      `json:"priority,omitempty"`
	BlockedByRefs   []string `json:"blockedByRefs,omitempty"`
	Ref             string   `json:"ref"`
	Title           string   `json:"title"`
	Due             string   `json:"due,omitempty"`
	Deadline        string   `json:"deadline,omitempty"`
	Recurrence      string   `json:"recurrence,omitempty"`
	Project         string   `json:"project,omitempty"`
	Category        string   `json:"category,omitempty"`
	Location        string   `json:"location,omitempty"`
	Notes           string   `json:"notes,omitempty"`
	Recurring       bool     `json:"recurring,omitempty"`
	Shared          bool     `json:"shared,omitempty"`
	ReadOnly        bool     `json:"readOnly,omitempty"`
}

type meteorWritableProject struct {
	Name   string `json:"name"`
	Shared bool   `json:"shared,omitempty"`
}

type meteorCalendarAgentInput struct {
	meteorControls
	ScheduleHints     []meteorScheduleHint    `json:"scheduleHints,omitempty"`
	PendingDraftCount int                     `json:"pendingDraftCount,omitempty"`
	Connection        string                  `json:"connection,omitempty"`
	Text              string                  `json:"text"`
	Images            []assistant.Image       `json:"images,omitempty"`
	Consent           bool                    `json:"consent,omitempty"`
	Zone              string                  `json:"zone,omitempty"`
	SelectedDays      []string                `json:"selectedDays,omitempty"`
	ViewFrom          string                  `json:"viewFrom,omitempty"`
	ViewTo            string                  `json:"viewTo,omitempty"`
	Tasks             []meteorCalendarTask    `json:"tasks,omitempty"`
	WritableProjects  []meteorWritableProject `json:"writableProjects,omitempty"`
	Categories        []string                `json:"categories,omitempty"`
	AutoLocation      bool                    `json:"autoLocation,omitempty"`
	LocationContext   *meteorLocationContext  `json:"locationContext,omitempty"`
}

type meteorAgentClarify struct {
	Reason        string   `json:"reason,omitempty"`
	Actions       []string `json:"actions,omitempty"`
	QuickReplies  []string `json:"quickReplies,omitempty"`
	Question      string   `json:"question"`
	SuggestedDays []string `json:"suggestedDays,omitempty"`
	DraftTitle    string   `json:"draftTitle,omitempty"`
}

type meteorAgentOp struct {
	Kind            string   `json:"kind"`
	TargetRefs      []string `json:"targetRefs"`
	Project         string   `json:"project,omitempty"`
	ClearProj       bool     `json:"clearProject,omitempty"`
	Labels          []string `json:"labels,omitempty"`
	Due             string   `json:"due,omitempty"`
	ShiftDays       int      `json:"shiftDays,omitempty"`
	WaitGroup       string   `json:"waitGroup,omitempty"`
	Recurrence      string   `json:"recurrence,omitempty"`
	ClearRecurrence bool     `json:"clearRecurrence,omitempty"`
	ReminderMinutes *int     `json:"reminderMinutes,omitempty"`
	Urgent          *bool    `json:"urgent,omitempty"`
	ClearReminder   bool     `json:"clearReminder,omitempty"`
}

type meteorCalendarAgentResponse struct {
	ReminderMinutes *int                `json:"reminderMinutes,omitempty"`
	ClearReminder   bool                `json:"clearReminder,omitempty"`
	DefaultReminder bool                `json:"defaultReminder,omitempty"`
	FollowUp        string              `json:"followUp,omitempty"`
	QuickReplies    []string            `json:"quickReplies,omitempty"`
	RequiredIndices []int               `json:"requiredIndices,omitempty"`
	Effort          string              `json:"effort,omitempty"`
	Diagnostics     *meteorDiagnostics  `json:"diagnostics,omitempty"`
	Mode            string              `json:"mode"`
	Reply           string              `json:"reply,omitempty"`
	Clarify         *meteorAgentClarify `json:"clarify,omitempty"`
	Operations      []meteorAgentOp     `json:"operations,omitempty"`
	Creates         []meteorTask        `json:"creates,omitempty"`
}

func (s *Server) registerMeteorCalendarAgent(mux *routes) {
	policy := ownerOnly("use calendar agent")
	if s.meteorLinks != nil && s.meteorLinks.provider != nil {
		policy = signedIn
	}
	mux.handle("POST /api/meteor/calendar-agent", policy.FullTokens().DemoDenied(), s.handleMeteorCalendarAgent)
	mux.handle("POST /api/meteor/calendar-agent/jobs", policy.FullTokens().DemoDenied(), s.handleMeteorCalendarAgentJobCreate)
	mux.handle("GET /api/meteor/calendar-agent/jobs/{id}", policy.FullTokens().DemoDenied(), s.handleMeteorCalendarAgentJobGet)
	mux.handle("DELETE /api/meteor/calendar-agent/jobs/{id}", policy.FullTokens().DemoDenied(), s.handleMeteorCalendarAgentJobDelete)
}

type meteorPreparedCalAgent struct {
	uid   string
	grant *meteorGrant
	in    meteorCalendarAgentInput
}

func (s *Server) prepareMeteorCalendarAgent(w http.ResponseWriter, r *http.Request) (*meteorPreparedCalAgent, bool) {
	w.Header().Set("Cache-Control", "no-store")
	ctx, p := r.Context(), s.meteor
	if sessionFrom(ctx) == nil && tokenFrom(ctx).Scope != auth.ScopeApp {
		writeError(w, http.StatusForbidden, "session_required", "sign in to use calendar agent")
		return nil, false
	}
	uid := userFrom(ctx).ID
	g, personal := s.personalMeteor(uid)
	if s.meteorLinks.provider != nil && g == nil {
		writeError(w, http.StatusConflict, "connection_required", "check your personal Meteor connection")
		return nil, false
	}
	if !personal && userFrom(ctx).Role != auth.RoleOwner {
		writeError(w, http.StatusForbidden, "forbidden", "connect your own account to use calendar agent")
		return nil, false
	}
	if personal && g == nil || !personal && p.limit == nil {
		writeError(w, http.StatusConflict, "assistant_disabled", "calendar agent provider is unavailable")
		return nil, false
	}
	encrypted, err := s.keys().Enabled(ctx, uid)
	if err != nil {
		s.internal(w, err)
		return nil, false
	}
	if encrypted {
		writeError(w, http.StatusConflict, "encryption_enabled", "use local calendar actions on encrypted accounts")
		return nil, false
	}
	var in meteorCalendarAgentInput
	if err := readJSONLimit(r, &in, 16<<20); err != nil {
		badBody(w, err)
		return nil, false
	}
	if len(in.Text) > 48<<10 {
		writeError(w, http.StatusRequestEntityTooLarge, "too_large", "request text is too large")
		return nil, false
	}
	if !in.Consent {
		writeError(w, http.StatusForbidden, "consent_required", "allow model processing before requesting suggestions")
		return nil, false
	}
	if g != nil && in.Connection != g.ID || g == nil && in.Connection != "" {
		writeError(w, http.StatusConflict, "provider_changed", "check your AI connection")
		return nil, false
	}
	in.Connection = ""
	if !validateMeteorImages(w, in.Images) {
		return nil, false
	}
	if in.Zone == "" {
		in.Zone = "Asia/Shanghai"
	}
	if !meteorString(in.Zone, 64) || in.Zone == "Local" {
		writeError(w, http.StatusBadRequest, "invalid_input", "invalid time zone")
		return nil, false
	}
	if _, err := time.LoadLocation(in.Zone); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_input", "unknown time zone")
		return nil, false
	}
	in.Text = strings.TrimSpace(in.Text)
	in.restrict()
	if !in.meteorControls.valid() || !validateCalendarAgentInput(in) {
		writeError(w, http.StatusBadRequest, "invalid_input", "invalid calendar agent payload")
		return nil, false
	}
	return &meteorPreparedCalAgent{uid: uid, grant: g, in: in}, true
}

func (s *Server) handleMeteorCalendarAgent(w http.ResponseWriter, r *http.Request) {
	liftMeteorWriteDeadline(w)
	s.submitMeteorCalendar(w, r, false)
}

func validateCalendarAgentInput(in meteorCalendarAgentInput) bool {
	if in.PendingDraftCount < 0 || in.PendingDraftCount > 60 || (in.PendingDraftCount > 0 && in.ResultVersion != 2) {
		return false
	}
	textLimit := 1500
	if in.ResultVersion == 2 {
		textLimit = 2000
	}
	textValid := meteorString(in.Text, textLimit) || (len(in.Images) > 0 && utf8.RuneCountInString(in.Text) <= textLimit)
	if (in.ResultVersion == 2 && len(in.Tasks) > in.limit()) || !textValid || len(in.SelectedDays) > 45 || len(in.Tasks) > 80 || len(in.WritableProjects) > 32 || len(in.Categories) > 32 {
		return false
	}
	for _, d := range in.SelectedDays {
		if _, err := time.Parse(time.DateOnly, d); err != nil {
			return false
		}
	}
	if in.ViewFrom != "" {
		if _, err := time.Parse(time.DateOnly, in.ViewFrom); err != nil {
			return false
		}
	}
	if in.ViewTo != "" {
		if _, err := time.Parse(time.DateOnly, in.ViewTo); err != nil {
			return false
		}
	}
	if in.ResultVersion == 2 && in.Mode == "plan" && !in.validPlanningWindow() {
		return false
	}
	for _, wp := range in.WritableProjects {
		if !meteorString(wp.Name, 64) {
			return false
		}
	}
	if slices.ContainsFunc(in.Categories, func(c string) bool { return !meteorString(c, 48) }) {
		return false
	}
	if !validateMeteorLocationContext(in.LocationContext) {
		return false
	}
	seen := make(map[string]bool, len(in.Tasks))
	for _, tk := range in.Tasks {
		if !validAgentTaskRef(tk.Ref) || seen[tk.Ref] || !validMeteorPlanFields(tk.DurationMinutes, tk.Priority, tk.BlockedByRefs) {
			return false
		}
		seen[tk.Ref] = true
		if !meteorString(tk.Title, 200) || utf8.RuneCountInString(tk.Project) > 64 || utf8.RuneCountInString(tk.Category) > 48 ||
			utf8.RuneCountInString(tk.Location) > 120 || utf8.RuneCountInString(tk.Notes) > 240 || utf8.RuneCountInString(tk.Recurrence) > 200 {
			return false
		}
		if !meteorDueValid(tk.Due) {
			return false
		}
		if tk.Deadline != "" {
			if _, err := time.Parse(time.DateOnly, tk.Deadline); err != nil {
				return false
			}
		}
	}
	return true
}

func validAgentTaskRef(ref string) bool {
	if len(ref) < 2 || len(ref) > 3 || ref[0] != 't' {
		return false
	}
	n, err := strconv.Atoi(ref[1:])
	return err == nil && n >= 1 && n <= 80
}

const meteorCalendarAgentPrompt = `你是流星日程的日历管理 Agent。仅输出一个 JSON 对象，严禁输出长篇闲聊或 Markdown 代码块外的文字。
根据用户意图从以下四种 mode 中选一：
1) "workflow"（批量管理已选/指定事项，例如归入项目、共享到协作项目、修改/添加分类标签、统一改期或顺延天数、移回待安排、删除、批量修改重复周期/单双周/启用周数/取消重复、批量修改提醒提前量或紧急闹钟）：
   不需要多余解释，reply 留空或仅写 20 字内摘要，输出 operations 数组。每个元素格式：
   {"kind":"set_project|add_labels|set_labels|reschedule|shift_days|move_waitlist|delete|set_recurrence|set_reminder","targetRefs":["t1","t2"],"project":"项目名","clearProject":false,"labels":["科研"],"due":"2026-12-25或2026-12-25T15:00","shiftDays":1,"waitGroup":"not_urgent_not_important","recurrence":"every monday until 2027-02-15","clearRecurrence":false,"reminderMinutes":15,"urgent":false,"clearReminder":false}
   规则：targetRefs 仅能引用输入 tasks 中的 ref 且不得修改 readOnly 为 true 的任务；project 必须原样匹配 writableProjects 中的名称（若移出项目则设 clearProject:true）；waitGroup 仅允许 "urgent_important"、"not_urgent_important"、"urgent_not_important"、"not_urgent_not_important"。
   set_recurrence 规则：recurrence 必须用标准英文重复语法（如 "every day"、"every weekday"、"every monday"、"every 2 weeks on wednesday"、"every monday until 2027-02-28"、"every week for 8 times"）；不同星期/不同课程若规则不同，请拆成多个 operation 分别指定对应 targetRefs（例如周一课用 "every monday until ..."，周三课用 "every wednesday until ..."）；取消重复时设 clearRecurrence:true。
   set_reminder 规则：reminderMinutes 为提前分钟数（0 表示准时提醒，15 表示提前 15 分钟），urgent 为 true 表示紧急闹钟、false 表示普通通知；关闭提醒设 clearReminder:true。
2) "answer"（询问某天/本周需要准备什么、日程概览或功能使用帮助）：
   输出精炼要点列表到 reply（用换行与"• "分点，总字数控制在 220 字以内）。若事项带有 location（地点）或跨城/外出信息，结合地点提醒路途预留、携带材料与衔接注意事项；若问本周准备事项，结合输入日程按优先级与时间归纳。
3) "create"（用户明确要在日历新增事项或导入图片课表/固定周期日程，且日期或星期明确：如只选中了 1 天 selectedDays=[D] 则未写日期时默认归入 D；若是课表或重复日程，每门固定课只输出 1 条带 recurrence 的事项，单周/双周用 "every 2 weeks on <weekday>" 并将单周 due 落在起始第 1 周、双周 due 落在第 2 周，最多 60 条）：
   输出 creates 数组：[{"title":"高等数学","notes":"一教 302","project":"学习","targetProject":"可选项目名","due":"2026-12-28T08:00","recurrence":"every monday until 2027-02-21","weekParity":"all","reminderMinutes":15,"urgent":false,"location":"可选地点","locationHint":"可选城市"}]。
4) "clarify"（用户想新增或改期，但同时选中了多天且未指明具体哪一天，或时间/对象表达含糊无法唯一确定）：
   输出 {"mode":"clarify","clarify":{"question":"一句简短追问，如：当前选中了多天，请选择要安排在哪一天或补充具体时间","suggestedDays":["2026-12-24","2026-12-25"],"draftTitle":"提取出的事项标题"}}。`

func sanitizeCalendarAgentResponse(out meteorCalendarAgentResponse, in meteorCalendarAgentInput) (meteorCalendarAgentResponse, error) {
	var empty meteorCalendarAgentResponse
	out.Reply = trimRunes(out.Reply, 1200)
	taskByRef := make(map[string]meteorCalendarTask, len(in.Tasks))
	for _, tk := range in.Tasks {
		if in.ResultVersion == 2 && in.Mode == "plan" && tk.FixedDate {
			tk.ReadOnly = true
		}
		taskByRef[tk.Ref] = tk
	}
	writableProj := make(map[string]bool, len(in.WritableProjects))
	for _, wp := range in.WritableProjects {
		writableProj[wp.Name] = true
	}

	switch out.Mode {
	case "draft_reminder":
		if in.ResultVersion != 2 || in.PendingDraftCount < 1 || len(out.Creates)+len(out.Operations) > 0 || out.Clarify != nil {
			return empty, errMeteor
		}
		if n := out.ReminderMinutes; n != nil {
			if *n < 0 || *n > 40320 || out.ClearReminder || out.DefaultReminder {
				return empty, errMeteor
			}
		} else if out.ClearReminder == out.DefaultReminder {
			return empty, errMeteor
		}
		return meteorCalendarAgentResponse{Mode: out.Mode, ReminderMinutes: out.ReminderMinutes, ClearReminder: out.ClearReminder, DefaultReminder: out.DefaultReminder}, nil
	case "answer":
		if out.Reply == "" {
			return empty, errMeteor
		}
		return meteorCalendarAgentResponse{Mode: "answer", Reply: out.Reply}, nil

	case "clarify":
		if out.Clarify == nil || !meteorString(out.Clarify.Question, 240) {
			return empty, errMeteor
		}
		actions := meteorActions(out.Clarify.Actions, out.Clarify.Reason)
		if in.ResultVersion == 2 && len(actions) == 0 {
			return empty, errMeteorEmptyTasks
		}
		days := make([]string, 0, min(len(out.Clarify.SuggestedDays), 14))
		for _, d := range out.Clarify.SuggestedDays {
			if _, err := time.Parse(time.DateOnly, d); err == nil && len(days) < 14 {
				days = append(days, d)
			}
		}
		return meteorCalendarAgentResponse{
			Mode:  "clarify",
			Reply: out.Reply,
			Clarify: &meteorAgentClarify{
				Question:      trimRunes(out.Clarify.Question, 240),
				Actions:       actions,
				QuickReplies:  meteorQuickReplies(out.Clarify.QuickReplies),
				SuggestedDays: days,
				DraftTitle:    trimRunes(out.Clarify.DraftTitle, 200),
			},
		}, nil

	case "workflow":
		if len(out.Operations) == 0 || len(out.Operations) > 30 {
			return empty, errMeteor
		}
		ops := make([]meteorAgentOp, 0, len(out.Operations))
		for _, op := range out.Operations {
			if cleanOp, ok := sanitizeCalendarAgentOp(op, taskByRef, writableProj); ok {
				ops = append(ops, cleanOp)
			}
		}
		if len(ops) == 0 {
			return empty, errMeteor
		}
		return meteorCalendarAgentResponse{Mode: "workflow", Reply: trimRunes(out.Reply, 120), Operations: ops}, nil

	case "create":
		if len(out.Creates) == 0 || len(out.Creates) > 60 {
			return empty, errMeteor
		}
		creates := make([]meteorTask, 0, len(out.Creates))
		for _, c := range out.Creates {
			c.Title = strings.TrimSpace(c.Title)
			if !meteorString(c.Title, 400) || utf8.RuneCountInString(c.Notes) > 2000 || !meteorDueValid(c.Due) || !meteorLead(c.ReminderMinutes) || !validMeteorDuration(c.DurationMinutes) {
				return empty, errMeteor
			}
			if !slices.Contains(in.Categories, c.Project) {
				c.Project = ""
			}
			if !writableProj[c.TargetProject] {
				c.TargetProject = ""
			}
			if !in.AutoLocation {
				c.Location, c.LocationHint = "", ""
			} else {
				c.Location = trimRunes(c.Location, 120)
				c.LocationHint = trimRunes(c.LocationHint, 64)
			}
			if c.Due == "" && len(in.SelectedDays) == 1 {
				c.Due = in.SelectedDays[0]
			}
			rec := sanitizeMeteorRecurrence(c.Recurrence, c.Due)
			parity := ""
			if rec != "" {
				parity = sanitizeMeteorWeekParity(c.WeekParity)
			}
			remMin := c.ReminderMinutes
			urgent := c.Urgent
			if c.Due == "" || remMin == nil {
				remMin = nil
				urgent = false
			}
			creates = append(creates, meteorTask{
				Title:           c.Title,
				DurationMinutes: c.DurationMinutes,
				Notes:           c.Notes,
				Project:         c.Project,
				TargetProject:   c.TargetProject,
				Due:             c.Due,
				Recurrence:      rec,
				WeekParity:      parity,
				ReminderMinutes: remMin,
				Urgent:          urgent,
				Location:        c.Location,
				LocationHint:    c.LocationHint,
			})
		}
		result := meteorCalendarAgentResponse{Mode: "create", Reply: trimRunes(out.Reply, 120), Creates: creates}
		if in.ResultVersion == 2 {
			result.FollowUp = trimRunes(out.FollowUp, 220)
			if result.FollowUp != "" {
				result.QuickReplies = meteorQuickReplies(out.QuickReplies)
			}
			for _, idx := range out.RequiredIndices {
				if result.FollowUp == "" || idx < 0 || idx >= len(creates) {
					return empty, errMeteorEmptyTasks
				}
				if !slices.Contains(result.RequiredIndices, idx) {
					result.RequiredIndices = append(result.RequiredIndices, idx)
				}
			}
		}
		return result, nil
	}
	return empty, errMeteor
}

func sanitizeCalendarAgentOp(
	op meteorAgentOp,
	taskByRef map[string]meteorCalendarTask,
	writableProj map[string]bool,
) (meteorAgentOp, bool) {
	refs := make([]string, 0, len(op.TargetRefs))
	seen := map[string]bool{}
	for _, ref := range op.TargetRefs {
		tk, ok := taskByRef[ref]
		if !ok || tk.ReadOnly || seen[ref] {
			continue
		}
		seen[ref] = true
		refs = append(refs, ref)
	}
	if len(refs) == 0 {
		return meteorAgentOp{}, false
	}
	cleanOp := meteorAgentOp{Kind: op.Kind, TargetRefs: refs}
	switch op.Kind {
	case "set_project":
		if op.ClearProj || op.Project == "" {
			cleanOp.ClearProj = true
		} else if writableProj[op.Project] {
			cleanOp.Project = op.Project
		} else {
			return meteorAgentOp{}, false
		}
	case "add_labels", "set_labels":
		lbls := make([]string, 0, min(len(op.Labels), 8))
		for _, l := range op.Labels {
			l = trimRunes(l, 48)
			if l != "" && len(lbls) < 8 {
				lbls = append(lbls, l)
			}
		}
		if len(lbls) == 0 && op.Kind == "add_labels" {
			return meteorAgentOp{}, false
		}
		cleanOp.Labels = lbls
	case "reschedule":
		if op.Due == "" || !meteorDueValid(op.Due) {
			return meteorAgentOp{}, false
		}
		cleanOp.Due = op.Due
	case "shift_days":
		if op.ShiftDays == 0 || op.ShiftDays < -365 || op.ShiftDays > 365 {
			return meteorAgentOp{}, false
		}
		cleanOp.ShiftDays = op.ShiftDays
	case "move_waitlist":
		switch op.WaitGroup {
		case "urgent_important", "not_urgent_important", "urgent_not_important", "not_urgent_not_important":
			cleanOp.WaitGroup = op.WaitGroup
		default:
			cleanOp.WaitGroup = "not_urgent_not_important"
		}
	case "delete":
	case "set_recurrence":
		if op.ClearRecurrence || strings.TrimSpace(op.Recurrence) == "" {
			cleanOp.ClearRecurrence = true
		} else {
			canon := sanitizeMeteorRecurrence(op.Recurrence, "")
			if canon == "" {
				return meteorAgentOp{}, false
			}
			cleanOp.Recurrence = canon
		}
	case "set_reminder":
		if op.ClearReminder {
			cleanOp.ClearReminder = true
		} else if op.ReminderMinutes != nil && meteorLead(op.ReminderMinutes) {
			v := *op.ReminderMinutes
			cleanOp.ReminderMinutes = &v
			if op.Urgent != nil {
				u := *op.Urgent
				cleanOp.Urgent = &u
			}
		} else {
			return meteorAgentOp{}, false
		}
	default:
		return meteorAgentOp{}, false
	}
	return cleanOp, true
}
