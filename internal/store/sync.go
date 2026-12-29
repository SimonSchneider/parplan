package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"regexp"
	"time"

	"github.com/simonschneider/parplan/internal/schema"
)

// Op is one edit made on a device: some fields of one entity.
type Op struct {
	Type   string                     `json:"type"`
	ID     string                     `json:"id"`
	Scope  string                     `json:"scope"`
	Fields map[string]json.RawMessage `json:"fields"`
	Stamp  string                     `json:"stamp"`
	// Create marks the op that brings a root entity, and so its scope, into
	// being.
	Create bool `json:"create,omitempty"`
}

// Rejection says why an op was dropped. The device then drops it too, and
// falls back to the server's state.
type Rejection string

const (
	Accepted          Rejection = ""
	RejectedInvalid   Rejection = "invalid"   // malformed, or doesn't fit the schema
	RejectedForbidden Rejection = "forbidden" // no such scope, or the role is too low
	RejectedConflict  Rejection = "conflict"  // the id is taken by something else
)

// SyncRequest uploads edits and asks for changes since the given cursors.
type SyncRequest struct {
	Ops     []Op             `json:"ops"`
	Cursors map[string]int64 `json:"cursors"` // by scope id
}

// SyncResponse brings a device up to date.
type SyncResponse struct {
	Results []Rejection `json:"results"` // one per op, "" when accepted
	// Scopes is everything the user can see now. A device forgets any other
	// scope, which is how revoking access takes effect.
	Scopes  []ScopeState `json:"scopes"`
	Changes []Entity     `json:"changes"`
	More    bool         `json:"more"` // sync again right away for the rest
	Now     int64        `json:"now"`  // server time, for correcting the device's clock
}

// ScopeState is the user's view of a scope.
type ScopeState struct {
	ID      string `json:"id"`
	Type    string `json:"type"`
	Role    Role   `json:"role"`
	Members int    `json:"members"` // people with access
	Cursor  int64  `json:"cursor"`  // opaque, echoed by the device on its next sync
	Reset   bool   `json:"reset"`   // forget the scope's entities before applying changes
}

// Entity is the merged state of a synced entity.
type Entity struct {
	ID     string                     `json:"id"`
	Type   string                     `json:"type"`
	Scope  string                     `json:"scope"`
	Fields map[string]json.RawMessage `json:"fields"`
	Stamps map[string]string          `json:"stamps"`
	seq    int64
}

const pageSize = 500

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

// Sync applies the user's edits and returns what they are missing, along with
// the users who should sync because of those edits.
func (s *Store) Sync(ctx context.Context, userID string, req SyncRequest) (SyncResponse, []string, error) {
	res := SyncResponse{Results: make([]Rejection, len(req.Ops)), Changes: []Entity{}, Now: s.now().UnixMilli()}
	var affected []string
	err := s.tx(ctx, func(tx *sql.Tx) error {
		touched := map[string]bool{}
		for i, op := range req.Ops {
			rejection, changed, err := s.apply(ctx, tx, userID, op, &affected)
			if err != nil {
				return err
			}
			res.Results[i] = rejection
			if changed {
				touched[op.Scope] = true
			}
		}
		for scope := range touched {
			users, err := usersWithAccess(ctx, tx, scope)
			if err != nil {
				return err
			}
			affected = append(affected, users...)
		}
		return s.pull(ctx, tx, userID, req.Cursors, &res)
	})
	if err != nil {
		return SyncResponse{}, nil, err
	}
	return res, affected, nil
}

func (s *Store) apply(ctx context.Context, tx *sql.Tx, userID string, op Op, affected *[]string) (_ Rejection, changed bool, _ error) {
	typ, ok := schema.Lookup(op.Type)
	if !ok || !idPattern.MatchString(op.ID) || !stampPattern.MatchString(op.Stamp) ||
		typ.Root != (op.ID == op.Scope) || typ.Validate(op.Fields) != nil {
		return RejectedInvalid, false, nil
	}
	stamp := op.Stamp
	if stampTime(stamp).After(s.now().Add(maxClockSkew)) {
		stamp = s.clock.next(s.now())
	}

	entity := Entity{ID: op.ID, Type: op.Type, Scope: op.Scope, Fields: map[string]json.RawMessage{}, Stamps: map[string]string{}}
	var gotType, gotScope string
	var fields, stamps []byte
	err := tx.QueryRowContext(ctx, `SELECT type, scope_id, fields, stamps FROM entities WHERE id = ?`, op.ID).
		Scan(&gotType, &gotScope, &fields, &stamps)
	exists := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", false, err
	}

	if typ.Root && !exists && op.Create {
		if err := s.createScope(ctx, tx, userID, op); err != nil {
			return "", false, err
		}
	}
	role, err := roleIn(ctx, tx, userID, op.Scope)
	if err != nil {
		return "", false, err
	}
	deletesScope := typ.Root && isTrue(op.Fields[schema.DeletedField])
	if role < Editor || deletesScope && role < Owner {
		return RejectedForbidden, false, nil
	}

	if exists {
		if gotType != op.Type || gotScope != op.Scope {
			return RejectedConflict, false, nil
		}
		if err := errors.Join(json.Unmarshal(fields, &entity.Fields), json.Unmarshal(stamps, &entity.Stamps)); err != nil {
			return "", false, err
		}
	}
	if !merge(&entity, op.Fields, stamp) {
		return Accepted, false, nil
	}
	if err := save(ctx, tx, entity); err != nil {
		return "", false, err
	}
	if deletesScope && isTrue(entity.Fields[schema.DeletedField]) {
		// Nobody has access once it is gone, so remember who had it.
		users, err := usersWithAccess(ctx, tx, op.Scope)
		if err != nil {
			return "", false, err
		}
		*affected = append(*affected, users...)
		_, err = tx.ExecContext(ctx, `UPDATE scopes SET deleted_at = ? WHERE id = ?`, s.now().UnixMilli(), op.Scope)
		return Accepted, true, err
	}
	return Accepted, true, nil
}

func (s *Store) createScope(ctx context.Context, tx *sql.Tx, userID string, op Op) error {
	if _, err := tx.ExecContext(ctx, `INSERT INTO scopes (id, type, created_at) VALUES (?, ?, ?)`, op.ID, op.Type, s.now().UnixMilli()); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO grants (scope_id, user_id, role) VALUES (?, ?, ?)`, op.ID, userID, Owner)
	return err
}

func save(ctx context.Context, tx *sql.Tx, e Entity) error {
	fields, err := json.Marshal(e.Fields)
	if err != nil {
		return err
	}
	stamps, err := json.Marshal(e.Stamps)
	if err != nil {
		return err
	}
	var seq int64
	if err := tx.QueryRowContext(ctx, `UPDATE sync_state SET seq = seq + 1 RETURNING seq`).Scan(&seq); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO entities (id, type, scope_id, seq, deleted, fields, stamps) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, deleted = excluded.deleted, fields = excluded.fields, stamps = excluded.stamps`,
		e.ID, e.Type, e.Scope, seq, isTrue(e.Fields[schema.DeletedField]), string(fields), string(stamps))
	return err
}

func (s *Store) pull(ctx context.Context, tx *sql.Tx, userID string, cursors map[string]int64, res *SyncResponse) error {
	var seq int64
	if err := tx.QueryRowContext(ctx, `SELECT seq FROM sync_state`).Scan(&seq); err != nil {
		return err
	}
	var err error
	res.Scopes, err = collect(ctx, tx, func(r *sql.Rows, sc *ScopeState) error {
		return r.Scan(&sc.ID, &sc.Type, &sc.Role, &sc.Members)
	}, `
		SELECT s.id, s.type, mine.role, (SELECT count(*) FROM access a WHERE a.scope_id = s.id)
		FROM access mine JOIN scopes s ON s.id = mine.scope_id
		WHERE mine.user_id = ?
		ORDER BY s.created_at, s.id`, userID)
	if err != nil {
		return err
	}

	// Most scopes share the same position, so resolve each cursor only once.
	positions := map[int64]int64{0: 0}
	handles := map[int64]int64{0: 0}
	room := pageSize
	for i := range res.Scopes {
		sc := &res.Scopes[i]
		cursor := cursors[sc.ID]
		after, known := positions[cursor]
		if !known {
			err := tx.QueryRowContext(ctx, `SELECT seq FROM sync_cursors WHERE cursor = ?`, cursor).Scan(&after)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			positions[cursor] = after
			if after > 0 {
				handles[after] = cursor
			}
		}
		// Missing, legacy and expired cursors, and cursors from a discarded
		// branch of a restored database, all need a new snapshot.
		sc.Reset = after == 0
		// One more than fits tells a full page from the end.
		found, err := collect(ctx, tx, scanEntity, `
			SELECT id, type, scope_id, seq, fields, stamps FROM entities
			WHERE scope_id = ? AND seq > ? AND NOT (deleted AND ?)
			ORDER BY seq LIMIT ?`, sc.ID, after, sc.Reset, room+1)
		if err != nil {
			return err
		}
		next := seq
		if len(found) > room {
			found = found[:room]
			res.More = true
			next = after
			if room > 0 {
				next = found[room-1].seq
			}
		}
		if _, ok := handles[next]; !ok {
			handle, err := s.cursorFor(ctx, tx, next)
			if err != nil {
				return err
			}
			handles[next] = handle
		}
		sc.Cursor = handles[next]
		room -= len(found)
		res.Changes = append(res.Changes, found...)
	}
	return nil
}

// Keep the wire format numeric for existing clients. Bit 52 keeps new
// cursors away from old sequence numbers, with 52 random bits below it.
func (s *Store) cursorFor(ctx context.Context, tx *sql.Tx, seq int64) (int64, error) {
	var cursor int64
	err := tx.QueryRowContext(ctx, `SELECT cursor FROM sync_cursors WHERE seq = ?`, seq).Scan(&cursor)
	if !errors.Is(err, sql.ErrNoRows) {
		return cursor, err
	}
	now := s.now()
	if _, err := tx.ExecContext(ctx, `DELETE FROM sync_cursors WHERE issued_at < ?`, now.Add(-90*24*time.Hour).UnixMilli()); err != nil {
		return 0, err
	}
	err = tx.QueryRowContext(ctx, `
		INSERT INTO sync_cursors (seq, cursor, issued_at)
		VALUES (?, (1 << 52) | (random() & ((1 << 52) - 1)), ?) RETURNING cursor`, seq, now.UnixMilli()).Scan(&cursor)
	return cursor, err
}

func scanEntity(r *sql.Rows, e *Entity) error {
	var fields, stamps []byte
	if err := r.Scan(&e.ID, &e.Type, &e.Scope, &e.seq, &fields, &stamps); err != nil {
		return err
	}
	return errors.Join(json.Unmarshal(fields, &e.Fields), json.Unmarshal(stamps, &e.Stamps))
}

func isTrue(raw json.RawMessage) bool { return string(raw) == "true" }
