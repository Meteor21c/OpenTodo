package httpapi

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/OpenTodoApp/opentodo/internal/assistant"
	"github.com/OpenTodoApp/opentodo/internal/auth"
)

const (
	meteorJobKindParse    = "parse"
	meteorJobKindCalAgent = "calendar_agent"

	meteorJobRunning  = "running"
	meteorJobDone     = "done"
	meteorJobFailed   = "error"
	meteorJobCanceled = "canceled"

	meteorModelTimeout  = 4 * time.Minute
	meteorJobTimeout    = meteorModelTimeout + 15*time.Second
	meteorUploadTimeout = 120 * time.Second
	meteorJobTTL        = 10 * time.Minute
	meteorJobMaxTotal   = 512
	meteorJobMaxPerUser = 4
	meteorSyncTimeout   = 110 * time.Second
	meteorWriteTimeout  = meteorSyncTimeout + 15*time.Second
)

type meteorJobError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Status  int    `json:"status,omitempty"`
}

type meteorJob struct {
	done         chan struct{}
	operation    meteorOperation
	id           string
	uid          string
	kind         string
	connectionID string
	status       string
	result       any
	err          *meteorJobError
	createdAt    time.Time
	updatedAt    time.Time
	cancel       context.CancelFunc
}

type meteorJobSnapshot struct {
	JobID        string          `json:"jobId"`
	Status       string          `json:"status"`
	Result       any             `json:"result,omitempty"`
	Error        *meteorJobError `json:"error,omitempty"`
	connectionID string
}

// meteorJobStore keeps short-lived, memory-only AI capture and calendar-agent jobs
// detached from the upload HTTP request so mobile cellular NAT resets, iOS backgrounding,
// and in-app route switches never abort upstream model calls or waste billing.
type meteorJobStore struct {
	operations map[meteorOperation]meteorReceipt
	mu         sync.Mutex
	jobs       map[string]*meteorJob
	wg         sync.WaitGroup
}

func newMeteorJobStore() *meteorJobStore {
	return &meteorJobStore{jobs: make(map[string]*meteorJob), operations: make(map[meteorOperation]meteorReceipt)}
}

func liftMeteorWriteDeadline(w http.ResponseWriter) {
	// A connection deadline is wall-clock time, not the server's (pinnable) clock.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(meteorWriteTimeout))
}

// writeMeteorError answers the synchronous capture and calendar-agent routes.
// The codes stay literal writeError calls so the v1 surface and error-code
// fixtures keep seeing them; behavior matches the pre-job routes exactly.
func writeMeteorError(w http.ResponseWriter, err error, personal bool, fallbackMsg string) {
	switch {
	case personal && errors.Is(err, errMeteorAuthorization):
		writeError(w, http.StatusBadGateway, "connection_rejected", "check your personal Meteor connection")
	case errors.Is(err, errMeteorImagesUnsupported):
		writeError(w, http.StatusUnprocessableEntity, assistant.CodeImagesUnsupported, "the selected model does not support image recognition")
	case errors.Is(err, errMeteorForbidden):
		writeError(w, http.StatusBadGateway, "provider_forbidden", "check access to the selected model")
	case errors.Is(err, errMeteorLimited):
		writeError(w, http.StatusBadGateway, "provider_limited", "model request limited, try again later")
	case errors.Is(err, errMeteorGrant), errors.Is(err, errMeteorTruncated), errors.Is(err, errMeteorRefusal), errors.Is(err, context.DeadlineExceeded):
		status, code, message := meteorErrorSpec(err, personal, fallbackMsg)
		writeError(w, status, code, message)
	default:
		writeError(w, http.StatusBadGateway, "upstream_failed", fallbackMsg)
	}
}

// meteorErrorSpec is the same mapping for detached jobs, whose outcome is read
// later from GET .../jobs/{id}; a job that ran out of time reports upstream_timeout.
func meteorErrorSpec(err error, personal bool, fallbackMsg string) (int, string, string) {
	switch {
	case personal && errors.Is(err, errMeteorAuthorization):
		return http.StatusBadGateway, "connection_rejected", "check your personal Meteor connection"
	case errors.Is(err, errMeteorImagesUnsupported):
		return http.StatusUnprocessableEntity, assistant.CodeImagesUnsupported, "the selected model does not support image recognition"
	case errors.Is(err, errMeteorForbidden):
		return http.StatusBadGateway, "provider_forbidden", "check access to the selected model"
	case errors.Is(err, errMeteorLimited):
		return http.StatusBadGateway, "provider_limited", "model request limited, try again later"
	case errors.Is(err, errMeteorTruncated):
		return http.StatusBadGateway, "output_truncated", "model output incomplete"
	case errors.Is(err, errMeteorRefusal):
		return http.StatusBadGateway, "model_refused", "model declined to extract tasks"
	case errors.Is(err, errMeteorGrant):
		return http.StatusConflict, "provider_changed", "check your AI connection"
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout, "upstream_timeout", "model request timed out"
	default:
		return http.StatusBadGateway, "upstream_failed", fallbackMsg
	}
}

func (st *meteorJobStore) pruneLocked(now time.Time) {
	for k, rec := range st.operations {
		if now.After(rec.expiry) {
			delete(st.operations, k)
		}
	}
	perUser := make(map[string][]*meteorJob)
	for id, j := range st.jobs {
		if j.status == meteorJobRunning {
			if now.Sub(j.createdAt) > meteorJobTimeout+time.Minute {
				if j.cancel != nil {
					j.cancel()
				}
				close(j.done)
				delete(st.jobs, id)
			}
			continue
		}
		if now.Sub(j.updatedAt) > meteorJobTTL {
			delete(st.jobs, id)
			continue
		}
		perUser[j.uid] = append(perUser[j.uid], j)
	}
	for _, list := range perUser {
		if len(list) <= meteorJobMaxPerUser {
			continue
		}
		slices.SortFunc(list, func(a, b *meteorJob) int {
			if a.updatedAt.Before(b.updatedAt) {
				return -1
			}
			if a.updatedAt.After(b.updatedAt) {
				return 1
			}
			return 0
		})
		for _, old := range list[:len(list)-meteorJobMaxPerUser] {
			delete(st.jobs, old.id)
		}
	}
	if len(st.jobs) <= meteorJobMaxTotal {
		return
	}
	finished := make([]*meteorJob, 0, len(st.jobs))
	for _, j := range st.jobs {
		if j.status != meteorJobRunning {
			finished = append(finished, j)
		}
	}
	slices.SortFunc(finished, func(a, b *meteorJob) int {
		if a.updatedAt.Before(b.updatedAt) {
			return -1
		}
		if a.updatedAt.After(b.updatedAt) {
			return 1
		}
		return 0
	})
	for _, old := range finished {
		if len(st.jobs) <= meteorJobMaxTotal {
			break
		}
		delete(st.jobs, old.id)
	}
}

func (st *meteorJobStore) complete(id string, res any, jerr *meteorJobError, now time.Time) {
	st.mu.Lock()
	defer st.mu.Unlock()
	j, ok := st.jobs[id]
	if !ok || j.status != meteorJobRunning {
		return
	}
	j.cancel = nil
	st.finishLocked(j, now)
	if jerr != nil {
		j.status = meteorJobFailed
		j.err = jerr
		j.result = nil
		return
	}
	j.status = meteorJobDone
	j.result = res
	j.err = nil
}

func (st *meteorJobStore) get(id, uid, kind string, now time.Time) (*meteorJobSnapshot, bool) {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.pruneLocked(now)
	j, ok := st.jobs[id]
	if !ok || j.uid != uid || j.kind != kind {
		return nil, false
	}
	snap := &meteorJobSnapshot{
		JobID:        j.id,
		Status:       j.status,
		Result:       j.result,
		connectionID: j.connectionID,
	}
	if j.err != nil {
		cp := *j.err
		snap.Error = &cp
	}
	return snap, true
}

func (st *meteorJobStore) cancelJob(id, uid, kind string, now time.Time) (string, context.CancelFunc) {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.pruneLocked(now)
	j, ok := st.jobs[id]
	if !ok || j.uid != uid || j.kind != kind {
		return "", nil
	}
	fn := j.cancel
	j.cancel = nil
	if j.status == meteorJobRunning {
		j.status = meteorJobCanceled
		j.result = nil
		j.err = nil
		st.finishLocked(j, now)
	}
	return j.status, fn
}

// An operation reference can recover a lost upload acknowledgement. It is not
// a job ID and is only meaningful within the active user, grant and route.
func (s *Server) meteorJobID(ref, uid, kind string) string {
	op, lookup := strings.CutPrefix(ref, "op.")
	if !lookup {
		if meteorProof(ref) {
			return ref
		}
		return ""
	}
	if !meteorOperationID.MatchString(op) {
		return ""
	}
	key := meteorOperation{uid: uid, kind: kind, id: op}
	if g, selected := s.personalMeteor(uid); selected {
		if g == nil {
			return ""
		}
		key.connection = g.ID
	}
	st := s.meteorJobs
	st.mu.Lock()
	defer st.mu.Unlock()
	rec, ok := st.operations[key]
	if !ok || !s.now().Before(rec.expiry) {
		return ""
	}
	return rec.jobID
}

func (s *Server) handleMeteorJobGet(w http.ResponseWriter, r *http.Request, kind string) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	if sessionFrom(ctx) == nil && tokenFrom(ctx).Scope != auth.ScopeApp {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	uid := userFrom(ctx).ID
	encrypted, err := s.keys().Enabled(ctx, uid)
	if err != nil {
		s.internal(w, err)
		return
	}
	if encrypted {
		writeError(w, http.StatusConflict, "encryption_enabled", "use local capture on encrypted accounts")
		return
	}
	id := s.meteorJobID(r.PathValue("id"), uid, kind)
	if id == "" {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	snap, found := s.meteorJobs.get(id, uid, kind, s.now())
	if !found {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	if !s.meteorGrantMatches(uid, snap.connectionID) {
		writeJSON(w, http.StatusOK, meteorJobSnapshot{
			JobID:  snap.JobID,
			Status: meteorJobFailed,
			Error:  &meteorJobError{Code: "provider_changed", Message: "check your AI connection", Status: http.StatusConflict},
		})
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleMeteorJobDelete(w http.ResponseWriter, r *http.Request, kind string) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	if sessionFrom(ctx) == nil && tokenFrom(ctx).Scope != auth.ScopeApp {
		writeError(w, http.StatusForbidden, "session_required", "sign in to use smart capture")
		return
	}
	uid := userFrom(ctx).ID
	encrypted, err := s.keys().Enabled(ctx, uid)
	if err != nil {
		s.internal(w, err)
		return
	}
	if encrypted {
		writeError(w, http.StatusConflict, "encryption_enabled", "use local capture on encrypted accounts")
		return
	}
	id := s.meteorJobID(r.PathValue("id"), uid, kind)
	if id == "" {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	snap, found := s.meteorJobs.get(id, uid, kind, s.now())
	if !found {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	if !s.meteorGrantMatches(uid, snap.connectionID) {
		writeError(w, http.StatusConflict, "provider_changed", "check your AI connection")
		return
	}
	status, cancel := s.meteorJobs.cancelJob(id, uid, kind, s.now())
	if status == "" {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	if cancel != nil {
		cancel()
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobId": id, "status": status})
}

// Only the two bounded upload handlers need more than the normal 60s.
func allowMeteorUpload(w http.ResponseWriter) {
	c := http.NewResponseController(w)
	end := time.Now().Add(meteorUploadTimeout)
	_ = c.SetReadDeadline(end)
	_ = c.SetWriteDeadline(end.Add(10 * time.Second))
}

func (s *Server) handleMeteorParseJobCreate(w http.ResponseWriter, r *http.Request) {
	allowMeteorUpload(w)
	s.submitMeteorParse(w, r, true)
}

func (s *Server) handleMeteorParseJobGet(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobGet(w, r, meteorJobKindParse)
}

func (s *Server) handleMeteorParseJobDelete(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobDelete(w, r, meteorJobKindParse)
}

func (s *Server) handleMeteorCalendarAgentJobCreate(w http.ResponseWriter, r *http.Request) {
	allowMeteorUpload(w)
	s.submitMeteorCalendar(w, r, true)
}

func (s *Server) handleMeteorCalendarAgentJobGet(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobGet(w, r, meteorJobKindCalAgent)
}

func (s *Server) handleMeteorCalendarAgentJobDelete(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobDelete(w, r, meteorJobKindCalAgent)
}
