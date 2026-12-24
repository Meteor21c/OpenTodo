package push

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
)

// Regression tests for P0-3: `only_device` reminders must be enforced on the
// server dispatcher (both one-off and repeating Web Push, external `onDue`
// hooks, and Apple `Due` queries) with zero broadcast fallback when the target
// device has no active subscription.

func TestWebPushOnlyDeviceStrictFiltering(t *testing.T) {
	e := newTestEnv(t)
	pushA := newFakePush(t)
	pushB := newFakePush(t)
	ctx := context.Background()

	var (
		onDueMu  sync.Mutex
		onDueIDs []string
	)
	s := New(e.db, e.sync, e.dir, Options{
		AllowHTTP: true,
		Client:    pushA.srv.Client(),
		Now:       func() time.Time { return *e.clock },
	})
	s.SetReminderHook(func(_ context.Context, rem DueReminder) {
		onDueMu.Lock()
		onDueIDs = append(onDueIDs, rem.ID)
		onDueMu.Unlock()
	})

	if _, _, err := s.Upsert(ctx, "u1", "", pushA.input("dev-a", true)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Upsert(ctx, "u1", "", pushB.input("dev-b", true)); err != nil {
		t.Fatal(err)
	}

	now := e.clock.UnixMilli()
	e.apply(t, "u1", map[string]map[string]any{
		"task:t-a":    {"title": "仅A可见秘密事项", "completed_at": nil, "deleted_at": nil},
		"task:t-c":    {"title": "仅离线C可见事项", "completed_at": nil, "deleted_at": nil},
		"task:t-sync": {"title": "全端同步事项", "completed_at": nil, "deleted_at": nil},
		"reminder:r-a": {
			"task_id": "t-a", "kind": "absolute", "fire_at": now - 60_000,
			"only_device": "dev-a", "delivered_at": nil, "dismissed_at": nil, "deleted_at": nil,
		},
		"reminder:r-c": {
			"task_id": "t-c", "kind": "absolute", "fire_at": now - 60_000,
			"only_device": "dev-c-missing", "delivered_at": nil, "dismissed_at": nil, "deleted_at": nil,
		},
		"reminder:r-sync": {
			"task_id": "t-sync", "kind": "absolute", "fire_at": now - 60_000,
			"only_device": "", "delivered_at": nil, "dismissed_at": nil, "deleted_at": nil,
		},
	})

	if _, err := s.Tick(ctx); err != nil {
		t.Fatalf("Tick failed: %v", err)
	}

	gotA := pushA.received()
	gotB := pushB.received()

	// dev-a receives r-a (with OnlyDevice == "dev-a") and r-sync, never r-c.
	seenA := map[string]Payload{}
	for _, p := range gotA {
		seenA[p.ReminderID] = p
	}
	if len(gotA) != 2 || seenA["r-a"].OnlyDevice != "dev-a" || seenA["r-sync"].ReminderID != "r-sync" {
		t.Fatalf("dev-a received %+v, want r-a (onlyDevice=dev-a) and r-sync only", gotA)
	}
	if _, leaked := seenA["r-c"]; leaked {
		t.Fatalf("dev-a must never receive reminder scoped to missing dev-c: %+v", gotA)
	}

	// dev-b receives ONLY r-sync; zero delivery and zero title leakage for r-a / r-c.
	if len(gotB) != 1 || gotB[0].ReminderID != "r-sync" {
		t.Fatalf("dev-b received %+v, want ONLY r-sync", gotB)
	}
	for _, raw := range pushB.raws {
		if strings.Contains(raw, "仅A可见") || strings.Contains(raw, "仅离线C") {
			t.Fatalf("dev-b payload leaked device-scoped content: %s", raw)
		}
	}

	// External onDue channel must ONLY receive synced reminders, never only_device ones.
	onDueMu.Lock()
	defer onDueMu.Unlock()
	if len(onDueIDs) != 1 || onDueIDs[0] != "r-sync" {
		t.Fatalf("onDue received %v, want ONLY [r-sync]", onDueIDs)
	}
}

func TestRepeatWebPushOnlyDeviceStrictFiltering(t *testing.T) {
	e := newTestEnv(t)
	pushA := newFakePush(t)
	pushB := newFakePush(t)
	ctx := context.Background()

	var onDueCount int
	s := New(e.db, e.sync, e.dir, Options{
		AllowHTTP: true,
		Client:    pushA.srv.Client(),
		Now:       func() time.Time { return *e.clock },
	})
	s.SetReminderHook(func(_ context.Context, _ DueReminder) {
		onDueCount++
	})
	if _, _, err := s.Upsert(ctx, "u1", "", pushA.input("dev-a", true)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Upsert(ctx, "u1", "", pushB.input("dev-b", true)); err != nil {
		t.Fatal(err)
	}

	*e.clock = time.UnixMilli(utc("2026-12-03 10:00"))
	fire := utc("2026-12-01 09:00")
	e.apply(t, "u1", map[string]map[string]any{
		"task:course": {
			"title": "数据结构课", "recurrence": "every day",
			"due":          map[string]string{"date": "2026-12-01", "time": "09:00"},
			"completed_at": nil, "deleted_at": nil,
		},
		"reminder:r-course": {
			"task_id": "course", "kind": "relative", "offset_minutes": 0,
			"fire_at": fire, "delivered_at": fire, "dismissed_at": nil, "deleted_at": nil,
			"only_device": "dev-a",
		},
	})

	if _, err := s.Tick(ctx); err != nil {
		t.Fatalf("Tick failed: %v", err)
	}
	if got := pushA.received(); len(got) != 1 || got[0].ReminderID != "r-course" || got[0].OnlyDevice != "dev-a" {
		t.Fatalf("dev-a repeat push = %+v, want r-course with onlyDevice=dev-a", got)
	}
	if got := pushB.received(); len(got) != 0 {
		t.Fatalf("dev-b must receive 0 repeat pushes for dev-a reminder, got %+v", got)
	}
	if onDueCount != 0 {
		t.Fatalf("onDueCount = %d, want 0 for device-scoped repeat reminder", onDueCount)
	}
}

func TestAppleDueOnlyDeviceStrictFiltering(t *testing.T) {
	e := newAppleEnv(t)
	ctx := context.Background()
	now := e.clock.UnixMilli()

	e.apply(t, "u1", map[string]map[string]any{
		"task:t-iphone": {"title": "仅iPhoneA私密提醒", "completed_at": nil, "deleted_at": nil},
		"task:t-all":    {"title": "所有苹果端可见", "completed_at": nil, "deleted_at": nil},
		"reminder:r-iphone": {
			"task_id": "t-iphone", "kind": "absolute", "fire_at": now - 30_000,
			"only_device": "iphone-a", "delivered_at": nil, "dismissed_at": nil, "deleted_at": nil,
		},
		"reminder:r-all": {
			"task_id": "t-all", "kind": "absolute", "fire_at": now - 30_000,
			"only_device": "", "delivered_at": nil, "dismissed_at": nil, "deleted_at": nil,
		},
	})

	devA, err := e.apple.Register(ctx, "u1", "sess1", appleInput("iphone-a"))
	if err != nil {
		t.Fatal(err)
	}
	devB, err := e.apple.Register(ctx, "u1", "sess1", appleInput("ipad-b"))
	if err != nil {
		t.Fatal(err)
	}

	itemsA, err := e.apple.Due(ctx, devA)
	if err != nil {
		t.Fatal(err)
	}
	if len(itemsA) != 2 {
		t.Fatalf("iphone-a due count = %d (%+v), want 2", len(itemsA), itemsA)
	}

	itemsB, err := e.apple.Due(ctx, devB)
	if err != nil {
		t.Fatal(err)
	}
	if len(itemsB) != 1 || itemsB[0].ID != "r-all" {
		t.Fatalf("ipad-b due = %+v, want ONLY r-all (zero leakage of iphone-a reminder)", itemsB)
	}
	if strings.Contains(itemsB[0].Title, "私密") {
		t.Fatalf("ipad-b received unexpected title: %q", itemsB[0].Title)
	}
}
