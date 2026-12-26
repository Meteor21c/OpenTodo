package sync

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/OpenTodoApp/opentodo/internal/e2ee"
)

func TestMeteorMemoryValidation(t *testing.T) {
	check := func(raw string) error { return Validate(op("x", "meteor_memory", "m", "value", raw, 1, "A")) }
	quoted := func(v string) string {
		b, _ := json.Marshal(v)
		return string(b)
	}
	limit := `{"v":"` + strings.Repeat("é", 2044) + `"}`
	for _, v := range []string{limit, ` {"minutes":25} `, "enc:v1:" + strings.Repeat("A", 6000)} {
		if err := check(quoted(v)); err != nil {
			t.Error(err)
		}
	}
	for _, raw := range []string{quoted(limit + " "), `{}`, `"[]"`, `"null"`, `"{"`, `"enc:fake"`, `null`} {
		if check(raw) == nil {
			t.Error("invalid rule accepted")
		}
	}
	if !e2ee.IsContentField("meteor_memory", "value") || e2ee.IsContentField("meteor_memory", "deleted_at") {
		t.Error("wrong content classification")
	}
}

func TestMeteorMemoryPersonalIncrementalAndDeletion(t *testing.T) {
	f := newSharing(t)
	f.add("alice", "bob", "editor")
	const kind = "meteor_memory"
	f.apply("alice", "phone", f.op(kind, "a", "value", `"{\"minutes\":10}"`), f.op(kind, "b", "value", `"{\"minutes\":20}"`))
	_, cursor := f.pullAll("alice", "desktop", 0)
	f.apply("alice", "desktop", f.op(kind, "b", "value", `"{\"minutes\":25}"`))
	f.apply("alice", "phone", f.op(kind, "a", "value", `"{\"minutes\":15}"`))
	ops, _ := f.pullAll("alice", "desktop", cursor)
	if len(ops) != 1 || ops[0].EntityID != "a" || f.field("alice", kind, "b", "value") != `"{\"minutes\":25}"` {
		t.Fatal("independent offline edits did not converge incrementally")
	}
	f.apply("alice", "desktop", f.op(kind, "a", "deleted_at", "1000"))
	f.apply("alice", "phone", f.op(kind, "a", "value", `"{\"minutes\":30}"`))
	live, err := f.s.List(f.ctx, "alice", kind, false)
	if err != nil || len(live) != 1 || live[0].String("id") != "b" {
		t.Fatalf("a late edit restored the deleted rule, or lost its neighbour: %v", err)
	}
	if got := f.scopesOf(kind, "a"); !slices.Equal(got, []string{PersonalScope("alice")}) {
		t.Fatal("rule left the personal scope")
	}
	if peer, _ := f.pullAll("bob", "B", 0); slices.ContainsFunc(peer, func(o Op) bool { return o.Entity == kind }) {
		t.Fatal("collaborator received private rules")
	}
	if f.apply("bob", "B", f.op(kind, "a", "value", `"{}"`)).Applied != 0 {
		t.Fatal("collaborator wrote to another user's rule")
	}
	if other, _, err := f.s.MeteorMemoryPage(f.ctx, "bob", ""); err != nil || len(other) != 0 {
		t.Fatalf("private rule reached a collaborator's replay: %v", err)
	}
	if limited, _, err := f.s.MeteorMemoryPage(WithReach(f.ctx, []string{"w"}), "alice", ""); err != nil || len(limited) != 0 {
		t.Fatalf("workspace-only replay: %v", err)
	}
}

func TestMeteorMemoryUpgradePagesHaveOnlyWholeCurrentRows(t *testing.T) {
	f := newSharing(t)
	var changes []Op
	for i := 0; i <= meteorMemoryPage; i++ {
		id := fmt.Sprintf("row-%03d", i)
		changes = append(changes, f.op("meteor_memory", id, "value", `"{\"old\":1}"`), f.op("meteor_memory", id, "value", `"{}"`),
			f.op("meteor_memory", id, "created_at", "1"), f.op("meteor_memory", id, "deleted_at", "2"))
	}
	f.apply("alice", "phone", changes...)
	page, next, err := f.s.MeteorMemoryPage(f.ctx, "alice", "")
	if err != nil || next == "" || len(page) != 3*meteorMemoryPage || next != page[len(page)-1].EntityID {
		t.Fatalf("first page: %d, next=%q, %v", len(page), next, err)
	}
	last, end, err := f.s.MeteorMemoryPage(f.ctx, "alice", next)
	if err != nil || end != "" || len(last) != 3 || last[0].EntityID <= next {
		t.Fatalf("last page: %d, next=%q, %v", len(last), end, err)
	}
	for _, o := range append(page, last...) {
		if o.Entity != "meteor_memory" || o.Device != "phone" || o.TS == 0 || (o.Field == "value" && string(o.Value) != `"{}"`) {
			t.Fatal("replay included history, unrelated data or omitted a stamp")
		}
	}
}
