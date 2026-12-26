package sync

import (
	"context"
	"encoding/json"

	"github.com/OpenTodoApp/opentodo/internal/ids"
)

// The old client skipped unknown entities while advancing its cursor. An
// upgraded client requests the winning fields once, in small pages, without
// replaying the account's calendar, notes or superseded memory. Keep whole
// rows together so a deleted rule never appears live between pages.
const meteorMemoryPage = 16

// MeteorMemoryPage returns the caller's personal schedule rules after an
// exclusive row id, and the last id served if another page follows. Only
// the transport id is new: the original field stamp authenticates ciphertext
// and makes retries and overlap with the regular incremental pull idempotent.
func (s *Service) MeteorMemoryPage(ctx context.Context, userID, after string) ([]Op, string, error) {
	if Reached(ctx) {
		return nil, "", nil
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT entity_id, field, value, ts, device
		FROM scope_fields WHERE scope_id = ? AND entity = 'meteor_memory' AND entity_id > ?
		ORDER BY entity_id, field LIMIT ?`, PersonalScope(userID), after, meteorMemoryPage*len(Schema["meteor_memory"])+1)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	var ops []Op
	var last string
	n := 0
	for rows.Next() {
		op := Op{Entity: "meteor_memory", Actor: userID}
		var v string
		if err := rows.Scan(&op.EntityID, &op.Field, &v, &op.TS, &op.Device); err != nil {
			return nil, "", err
		}
		if last != op.EntityID {
			if n == meteorMemoryPage {
				return ops, last, nil
			}
			last = op.EntityID
			n++
		}
		op.ID, op.Value = ids.New(), json.RawMessage(v)
		ops = append(ops, op)
	}
	return ops, "", rows.Err()
}
