package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"
)

// Operation keys stay in process and are scoped to the authenticated grant and
// operation type. A compact receipt outlives the per-user result cache. When a
// result has already been evicted, re-submission must still not bill a new call.
type meteorOperation struct{ uid, connection, kind, id string }
type meteorReceipt struct {
	jobID  string
	expiry time.Time
}

func (st *meteorJobStore) finishLocked(j *meteorJob, now time.Time) {
	j.updatedAt = now
	close(j.done)
	if j.operation.id != "" {
		st.operations[j.operation] = meteorReceipt{j.id, now.Add(meteorJobTTL)}
	}
}

type meteorWork struct {
	key      meteorOperation
	grant    *meteorGrant
	images   bool
	refine   bool
	controls meteorControls
	run      func(context.Context, *meteorParser, time.Time) (any, error)
}

func (s *Server) submitMeteorParse(w http.ResponseWriter, r *http.Request, async bool) {
	prep, ok := s.prepareMeteorParse(w, r)
	if !ok {
		return
	}
	s.submitMeteor(w, r, async, meteorWork{
		key: meteorOperation{uid: prep.uid, kind: meteorJobKindParse, id: prep.in.OperationID}, grant: prep.grant,
		images: len(prep.in.Images) > 0, refine: prep.in.Instruction != "", controls: prep.in.meteorControls,
		run: func(ctx context.Context, p *meteorParser, now time.Time) (any, error) {
			defer func() { prep.in.Images = nil }()
			return p.parse(ctx, prep.in, now)
		},
	})
}

func (s *Server) submitMeteorCalendar(w http.ResponseWriter, r *http.Request, async bool) {
	prep, ok := s.prepareMeteorCalendarAgent(w, r)
	if !ok {
		return
	}
	s.submitMeteor(w, r, async, meteorWork{
		key: meteorOperation{uid: prep.uid, kind: meteorJobKindCalAgent, id: prep.in.OperationID}, grant: prep.grant,
		images: len(prep.in.Images) > 0, controls: prep.in.meteorControls,
		run: func(ctx context.Context, p *meteorParser, now time.Time) (any, error) {
			defer func() { prep.in.Images = nil }()
			return p.runCalendarAgent(ctx, prep.in, now)
		},
	})
}

// Acquire is nonblocking. Do this under the store lock so a concurrent replay
// sees the first job before it can be turned away as busy or counted twice.
func (s *Server) acquireMeteor(work meteorWork) (*meteorParser, func(), bool) {
	uid := work.key.uid
	p := *s.meteor
	var release func()
	if g := work.grant; g != nil {
		rel, err := s.assistant.Acquire(uid)
		if err != nil {
			return nil, nil, false
		}
		release = rel
		p.endpoint = s.meteorLinks.provider.issuer + "/v1/chat/completions"
		p.groupID, p.model, p.key, p.client, p.limit = g.GroupID, g.Model, g.Token, s.meteorClient(uid, g), s.meteorLinks.parseLimit
	} else {
		select {
		case p.busy <- struct{}{}:
			release = func() { <-p.busy }
		default:
			return nil, nil, false
		}
	}
	if !p.limit.allow(uid) {
		release()
		return &p, nil, false
	}
	p.clock = s.now
	p.diag = &meteorDiagnostics{Attempts: []meteorModelAttempt{}}
	p.check = func(ctx context.Context) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		encrypted, err := s.keys().Enabled(ctx, uid)
		if err != nil || encrypted {
			return errMeteorGrant
		}
		if !s.meteorGrantMatches(uid, work.key.connection) {
			return errMeteorGrant
		}
		return nil
	}
	return &p, release, true
}

func (s *Server) meteorGrantMatches(uid, connection string) bool {
	current, selected := s.personalMeteor(uid)
	if connection == "" {
		return !selected
	}
	return current != nil && current.ID == connection
}

func (s *Server) submitMeteor(w http.ResponseWriter, r *http.Request, async bool, work meteorWork) {
	if work.grant != nil {
		work.key.connection = work.grant.ID
	}
	st := s.meteorJobs
	now := s.now()
	st.mu.Lock()
	st.pruneLocked(now)
	if rec, ok := st.operations[work.key]; ok {
		j := st.jobs[rec.jobID]
		st.mu.Unlock()
		if j == nil {
			expired := &meteorJobError{Code: "job_expired", Status: 404, Message: "job expired"}
			if async {
				writeJSON(w, http.StatusAccepted, meteorJobSnapshot{JobID: rec.jobID, Status: meteorJobFailed, Error: expired})
			} else {
				writeError(w, expired.Status, expired.Code, expired.Message)
			}
			return
		}
		if async {
			if snap, found := st.get(j.id, j.uid, j.kind, s.now()); found && s.meteorGrantMatches(j.uid, j.connectionID) {
				writeJSON(w, http.StatusAccepted, snap)
				return
			}
		}
		s.respondMeteor(w, r, j, async)
		return
	}
	if len(st.jobs) >= meteorJobMaxTotal || work.key.id != "" && len(st.operations) >= meteorJobMaxTotal*16 {
		st.mu.Unlock()
		writeError(w, http.StatusServiceUnavailable, "assistant_busy", "too many capture jobs in progress")
		return
	}
	p, release, ok := s.acquireMeteor(work)
	if !ok {
		st.mu.Unlock()
		if p != nil {
			refuseLimited(w, p.limit, work.key.uid, "too many capture requests")
		} else {
			writeError(w, http.StatusServiceUnavailable, "assistant_busy", "another request is in progress")
		}
		return
	}
	// Only detached work can outlive a synchronous response. Keep legacy
	// clients within their original per-call and write deadlines.
	timeout := meteorJobTimeout
	if !async {
		timeout = meteorWriteTimeout
		if p.client.Timeout == 0 || p.client.Timeout > meteorSyncTimeout {
			client := *p.client
			client.Timeout = meteorSyncTimeout
			p.client = &client
		}
	}
	if !async && work.key.id == "" {
		st.mu.Unlock()
		defer release()
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		result, err := s.executeMeteor(ctx, work, p, now, async)
		if err != nil {
			writeMeteorError(w, err, work.grant != nil, "could not generate suggestions")
			return
		}
		writeJSON(w, http.StatusOK, result)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	j := &meteorJob{id: meteorRandom(), uid: work.key.uid, kind: work.key.kind, connectionID: work.key.connection,
		operation: work.key, status: meteorJobRunning, createdAt: now, updatedAt: now, cancel: cancel, done: make(chan struct{})}
	st.jobs[j.id] = j
	if work.key.id != "" {
		st.operations[work.key] = meteorReceipt{j.id, now.Add(timeout + meteorJobTTL)}
	}
	st.mu.Unlock()
	st.wg.Go(func() {
		defer cancel()
		result, err := s.executeMeteor(ctx, work, p, now, async)
		release()
		if err != nil {
			status, code, msg := meteorErrorSpec(err, work.grant != nil, "could not generate suggestions")
			st.complete(j.id, nil, &meteorJobError{Code: code, Message: msg, Status: status}, s.now())
			return
		}
		st.complete(j.id, result, nil, s.now())
	})
	s.respondMeteor(w, r, j, async)
}

func (s *Server) executeMeteor(ctx context.Context, work meteorWork, p *meteorParser, started time.Time, async bool) (any, error) {
	p.diag.QueueMS = s.now().Sub(started).Milliseconds()
	result, err := work.run(ctx, p, started)
	if err == nil {
		err = p.check(ctx)
	}
	if s.log != nil && err != nil && !errors.Is(err, context.Canceled) {
		s.log.Warn("meteor request failed", "kind", work.key.kind, "mode", work.controls.Mode, "reason", meteorErrorCategory(err), "has_images", work.images, "refine", work.refine, "async", async, "attempts", len(p.diag.Attempts), "elapsed_ms", s.now().Sub(started).Milliseconds())
	}
	return result, err
}

func (s *Server) respondMeteor(w http.ResponseWriter, r *http.Request, j *meteorJob, async bool) {
	if async {
		// Polling also rechecks the current grant on an idempotent replay.
		writeJSON(w, http.StatusAccepted, map[string]any{"jobId": j.id, "status": meteorJobRunning})
		return
	}
	select {
	case <-r.Context().Done():
		return
	case <-j.done:
	}
	snap, ok := s.meteorJobs.get(j.id, j.uid, j.kind, s.now())
	if !ok || snap.Status == meteorJobCanceled {
		writeError(w, http.StatusConflict, "provider_changed", "job no longer available")
		return
	}
	if snap.Error != nil {
		writeError(w, snap.Error.Status, snap.Error.Code, snap.Error.Message)
		return
	}
	if !s.meteorGrantMatches(j.uid, j.connectionID) {
		writeError(w, http.StatusConflict, "provider_changed", "check your AI connection")
		return
	}
	writeJSON(w, http.StatusOK, snap.Result)
}
