package httpapi

import (
	"context"
	"errors"
	"net/http"
	"slices"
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

	meteorJobTimeout    = 125 * time.Second
	meteorJobTTL        = 10 * time.Minute
	meteorJobMaxTotal   = 512
	meteorJobMaxPerUser = 4
	meteorWriteTimeout  = 125 * time.Second
)

type meteorJobError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Status  int    `json:"status,omitempty"`
}

type meteorJob struct {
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
	mu   sync.Mutex
	jobs map[string]*meteorJob
	wg   sync.WaitGroup
}

func newMeteorJobStore() *meteorJobStore {
	return &meteorJobStore{jobs: make(map[string]*meteorJob)}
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
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout, "upstream_timeout", "model request timed out"
	default:
		return http.StatusBadGateway, "upstream_failed", fallbackMsg
	}
}

func (st *meteorJobStore) pruneLocked(now time.Time) {
	perUser := make(map[string][]*meteorJob)
	for id, j := range st.jobs {
		if j.status == meteorJobRunning {
			if now.Sub(j.createdAt) > meteorJobTimeout+time.Minute {
				if j.cancel != nil {
					j.cancel()
				}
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

func (st *meteorJobStore) start(uid, kind, connectionID string, now time.Time, cancel context.CancelFunc) (*meteorJob, bool) {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.pruneLocked(now)
	if len(st.jobs) >= meteorJobMaxTotal {
		return nil, false
	}
	id := meteorRandom()
	j := &meteorJob{
		id:           id,
		uid:          uid,
		kind:         kind,
		connectionID: connectionID,
		status:       meteorJobRunning,
		createdAt:    now,
		updatedAt:    now,
		cancel:       cancel,
	}
	st.jobs[id] = j
	return j, true
}

func (st *meteorJobStore) complete(id string, res any, jerr *meteorJobError, now time.Time) {
	st.mu.Lock()
	defer st.mu.Unlock()
	j, ok := st.jobs[id]
	if !ok || j.status != meteorJobRunning {
		return
	}
	j.cancel = nil
	j.updatedAt = now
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

func (st *meteorJobStore) cancelJob(id, uid, kind string, now time.Time) (bool, context.CancelFunc) {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.pruneLocked(now)
	j, ok := st.jobs[id]
	if !ok || j.uid != uid || j.kind != kind {
		return false, nil
	}
	fn := j.cancel
	j.cancel = nil
	if j.status == meteorJobRunning {
		j.status = meteorJobCanceled
		j.result = nil
		j.err = nil
		j.updatedAt = now
	}
	return true, fn
}

func (s *Server) handleMeteorJobGet(w http.ResponseWriter, r *http.Request, kind string) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	id := r.PathValue("id")
	if !meteorProof(id) || (sessionFrom(ctx) == nil && tokenFrom(ctx).Scope != auth.ScopeApp) {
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
	snap, found := s.meteorJobs.get(id, uid, kind, s.now())
	if !found {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	if snap.connectionID != "" {
		g, _ := s.personalMeteor(uid)
		if g == nil || g.ID != snap.connectionID {
			writeJSON(w, http.StatusOK, meteorJobSnapshot{
				JobID:  snap.JobID,
				Status: meteorJobFailed,
				Error:  &meteorJobError{Code: "provider_changed", Message: "check your AI connection", Status: http.StatusConflict},
			})
			return
		}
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
	id := r.PathValue("id")
	if !meteorProof(id) {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	found, cancel := s.meteorJobs.cancelJob(id, uid, kind, s.now())
	if !found {
		writeError(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	if cancel != nil {
		cancel()
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobId": id, "status": meteorJobCanceled})
}

func (s *Server) handleMeteorParseJobCreate(w http.ResponseWriter, r *http.Request) {
	prep, ok := s.prepareMeteorParse(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), meteorJobTimeout)
	job, started := s.meteorJobs.start(prep.uid, meteorJobKindParse, prep.connectionID, s.now(), cancel)
	if !started {
		cancel()
		prep.release()
		writeError(w, http.StatusServiceUnavailable, "assistant_busy", "too many capture jobs in progress")
		return
	}
	startedAt := s.now()
	hasImages := len(prep.in.Images) > 0
	hasRefine := prep.in.Instruction != ""
	s.meteorJobs.wg.Go(func() {
		defer cancel()
		defer prep.release()
		drafts, err := prep.parser.parse(ctx, prep.in, startedAt)
		// Drop input image bytes immediately after model execution.
		prep.in.Images = nil
		if err != nil {
			if !errors.Is(err, context.Canceled) && s.log != nil {
				s.log.Warn("meteor capture failed", "reason", meteorErrorCategory(err), "has_images", hasImages, "refine", hasRefine, "async", true)
			}
			status, code, msg := meteorErrorSpec(err, prep.personal, "could not generate suggestions")
			s.meteorJobs.complete(job.id, nil, &meteorJobError{Code: code, Message: msg, Status: status}, s.now())
			return
		}
		s.meteorJobs.complete(job.id, drafts, nil, s.now())
	})
	writeJSON(w, http.StatusAccepted, map[string]any{"jobId": job.id, "status": meteorJobRunning})
}

func (s *Server) handleMeteorParseJobGet(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobGet(w, r, meteorJobKindParse)
}

func (s *Server) handleMeteorParseJobDelete(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobDelete(w, r, meteorJobKindParse)
}

func (s *Server) handleMeteorCalendarAgentJobCreate(w http.ResponseWriter, r *http.Request) {
	prep, ok := s.prepareMeteorCalendarAgent(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), meteorJobTimeout)
	job, started := s.meteorJobs.start(prep.uid, meteorJobKindCalAgent, prep.connectionID, s.now(), cancel)
	if !started {
		cancel()
		prep.release()
		writeError(w, http.StatusServiceUnavailable, "assistant_busy", "too many calendar agent jobs in progress")
		return
	}
	startedAt := s.now()
	hasImages := len(prep.in.Images) > 0
	s.meteorJobs.wg.Go(func() {
		defer cancel()
		defer prep.release()
		out, err := prep.parser.runCalendarAgent(ctx, prep.in, startedAt)
		prep.in.Images = nil
		if err != nil {
			if !errors.Is(err, context.Canceled) && s.log != nil {
				s.log.Warn("meteor calendar agent failed", "reason", meteorErrorCategory(err), "has_images", hasImages, "async", true)
			}
			status, code, msg := meteorErrorSpec(err, prep.personal, "could not process calendar agent request")
			s.meteorJobs.complete(job.id, nil, &meteorJobError{Code: code, Message: msg, Status: status}, s.now())
			return
		}
		s.meteorJobs.complete(job.id, out, nil, s.now())
	})
	writeJSON(w, http.StatusAccepted, map[string]any{"jobId": job.id, "status": meteorJobRunning})
}

func (s *Server) handleMeteorCalendarAgentJobGet(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobGet(w, r, meteorJobKindCalAgent)
}

func (s *Server) handleMeteorCalendarAgentJobDelete(w http.ResponseWriter, r *http.Request) {
	s.handleMeteorJobDelete(w, r, meteorJobKindCalAgent)
}
