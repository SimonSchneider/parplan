package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

type fixture struct {
	*testing.T
	*Store
	path  string
	clock int64
}

func newFixture(t *testing.T) *fixture {
	path := filepath.Join(t.TempDir(), "test 1.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	f := &fixture{T: t, Store: s, path: path, clock: time.Now().Add(-time.Second).UnixMilli()} // or edits would come after what the server does next
	t.Cleanup(func() { f.Store.Close() })
	return f
}

func (f *fixture) must(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}

func (f *fixture) wantErr(got, want error) {
	f.Helper()
	if !errors.Is(got, want) {
		f.Fatalf("got error %v, want %v", got, want)
	}
}

// device is a simplified web app: it remembers cursors and entities.
type device struct {
	f        *fixture
	user     string
	cursors  map[string]int64
	entities map[string]Entity
	scopes   map[string]ScopeState
}

func (f *fixture) user(name string) *device {
	f.Helper()
	u, err := f.UpsertUser(f.Context(), "https://id.example.com", name, name, name+"@example.com")
	f.must(err)
	return f.device(u.ID)
}

func (f *fixture) device(user string) *device {
	return &device{f: f, user: user, cursors: map[string]int64{}, entities: map[string]Entity{}}
}

func (f *fixture) op(typ, scope, id, fields string) Op {
	f.Helper()
	f.clock++
	op := Op{Type: typ, Scope: scope, ID: id, Stamp: fmt.Sprintf("%012x0000-testtest", f.clock)}
	f.must(json.Unmarshal([]byte(fields), &op.Fields))
	op.Create = scope == id && !strings.Contains(fields, "deleted")
	return op
}

func (d *device) sync(ops ...Op) []Rejection {
	d.f.Helper()
	var results []Rejection
	for {
		res, _, err := d.f.Sync(d.f.Context(), d.user, SyncRequest{Ops: ops, Cursors: d.cursors})
		d.f.must(err)
		results = append(results, res.Results...)
		d.cursors, d.scopes = map[string]int64{}, map[string]ScopeState{}
		for _, s := range res.Scopes {
			d.cursors[s.ID], d.scopes[s.ID] = s.Cursor, s
			if s.Reset {
				maps.DeleteFunc(d.entities, func(_ string, e Entity) bool { return e.Scope == s.ID })
			}
		}
		for _, e := range res.Changes {
			d.entities[e.ID] = e
		}
		maps.DeleteFunc(d.entities, func(_ string, e Entity) bool { _, ok := d.scopes[e.Scope]; return !ok })
		if !res.More {
			return results
		}
		ops = nil
	}
}

func (d *device) push(ops ...Op) {
	d.f.Helper()
	for i, r := range d.sync(ops...) {
		if r != Accepted {
			d.f.Fatalf("op %d (%s %s) was rejected: %s", i, ops[i].Type, ops[i].ID, r)
		}
	}
}

func (d *device) wantRejected(want Rejection, op Op) {
	d.f.Helper()
	if got := d.sync(op); got[0] != want {
		d.f.Fatalf("got %q, want %q for %s", got[0], want, mustJSON(op))
	}
}

func (d *device) want(ids ...string) {
	d.f.Helper()
	got := []string{}
	for id, e := range d.entities {
		if !isTrue(e.Fields["deleted"]) {
			got = append(got, id)
		}
	}
	slices.Sort(got)
	slices.Sort(ids)
	if !slices.Equal(got, ids) {
		d.f.Fatalf("got %v, want %v", got, ids)
	}
}

// join adds a user to a scope by way of an invitation.
func (f *fixture) join(owner, guest *device, scope string, role Role) {
	f.Helper()
	token, err := f.CreateInvite(f.Context(), owner.user, scope, role)
	f.must(err)
	_, _, err = f.AcceptInvite(f.Context(), guest.user, token)
	f.must(err)
}

func TestReopenKeepsData(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`))
	f.must(f.Close())
	s, err := Open(f.path)
	f.must(err)
	f.Store = s
	fresh := f.device(a.user)
	fresh.sync()
	fresh.want("plan-aaa")
}

func TestSyncMergesFields(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	phone := f.device(a.user)
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`), f.op("child", "plan-aaa", "child-ada", `{"name":"Ada"}`))
	phone.sync()
	phone.want("plan-aaa", "child-ada")

	// Both edit offline, and the older edits arrive last.
	older, check := f.op("child", "plan-aaa", "child-ada", `{"name":"Ada Lovisa"}`), f.op("child", "plan-aaa", "child-ada", `{"birthDate":"2026-04-01"}`)
	newer := f.op("child", "plan-aaa", "child-ada", `{"name":"Ada Maria"}`)
	a.push(newer)
	phone.push(older, check)
	a.sync()
	for name, d := range map[string]*device{"laptop": a, "phone": phone} {
		if got := mustJSON(d.entities["child-ada"].Fields); got != `{"birthDate":"2026-04-01","name":"Ada Maria"}` {
			t.Errorf("%s has %s", name, got)
		}
	}
}

func TestSyncIsIdempotent(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	ops := []Op{f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`), f.op("child", "plan-aaa", "child-ada", `{"name":"Ada"}`)}
	a.push(ops...)
	before := a.cursors["plan-aaa"]
	a.push(ops...)
	if a.cursors["plan-aaa"] != before {
		t.Fatal("a retry counted as a change")
	}
}

func TestSyncPages(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	want := []string{}
	for l := range 3 {
		plan := fmt.Sprintf("plan-%04d", l)
		ops := []Op{f.op("plan", plan, plan, `{"name":"Family"}`)}
		want = append(want, plan)
		for i := range 450 {
			id := fmt.Sprintf("child-%d-%04d", l, i)
			ops = append(ops, f.op("child", plan, id, `{"name":"x"}`))
			want = append(want, id)
		}
		a.push(ops...)
	}
	a.want(want...)
	fresh := f.device(a.user)
	fresh.sync()
	fresh.want(want...)
}

func TestDeletedEntities(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	phone := f.device(a.user)
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`), f.op("child", "plan-aaa", "child-ada", `{"name":"Ada"}`))
	phone.sync()
	a.push(f.op("child", "plan-aaa", "child-ada", `{"deleted":true}`))
	phone.sync()
	phone.want("plan-aaa")
	fresh := f.device(a.user)
	fresh.sync()
	if _, ok := fresh.entities["child-ada"]; ok {
		t.Error("a new device was sent something deleted long ago")
	}
	a.push(f.op("child", "plan-aaa", "child-ada", `{"deleted":false}`))
	fresh.sync()
	fresh.want("plan-aaa", "child-ada")
}

func TestRejections(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`), f.op("child", "plan-aaa", "child-ada", `{"name":"Ada"}`))
	b.push(f.op("plan", "plan-bbb", "plan-bbb", `{"name":"Other"}`))

	b.wantRejected(RejectedForbidden, f.op("child", "plan-aaa", "child-ada", `{"name":"Eve"}`))
	b.wantRejected(RejectedForbidden, f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Mine now"}`))
	b.wantRejected(RejectedForbidden, f.op("child", "plan-zzz", "child-new0", `{"name":"x"}`))
	b.wantRejected(RejectedConflict, f.op("child", "plan-bbb", "child-ada", `{"name":"Stolen"}`))
	a.wantRejected(RejectedInvalid, f.op("nope", "plan-aaa", "child-new0", `{"name":"x"}`))
	a.wantRejected(RejectedInvalid, f.op("child", "plan-aaa", "child-new0", `{"nope":"x"}`))
	a.wantRejected(RejectedInvalid, f.op("child", "plan-aaa", "plan-aaa", `{"name":"x"}`))
	a.wantRejected(RejectedInvalid, f.op("plan", "plan-aaa", "child-new0", `{"name":"x"}`))
	unknown := f.op("plan", "plan-zzz", "plan-zzz", `{"name":"x"}`)
	unknown.Create = false
	a.wantRejected(RejectedForbidden, unknown)
	bad := f.op("child", "plan-aaa", "child-new0", `{"name":"x"}`)
	bad.Stamp = "zzz"
	a.wantRejected(RejectedInvalid, bad)

	// One bad op doesn't hold up the others.
	got := a.sync(bad, f.op("child", "plan-aaa", "child-good", `{"name":"x"}`))
	if !slices.Equal(got, []Rejection{RejectedInvalid, Accepted}) {
		t.Fatal(got)
	}
	a.want("plan-aaa", "child-ada", "child-good")
	if got := string(a.entities["child-ada"].Fields["name"]); got != `"Ada"` {
		t.Fatal("the child became", got)
	}
}

func TestFutureStampsAreBroughtBack(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`))
	far := func(name string) Op {
		op := f.op("plan", "plan-aaa", "plan-aaa", `{"name":"`+name+`"}`)
		op.Stamp = "0fffffffffff0000-testtest"
		return op
	}
	a.push(far("one"), far("two"))
	if got := string(a.entities["plan-aaa"].Fields["name"]); got != `"two"` {
		t.Fatal("the later of two edits lost, got", got)
	}
	f.clock = time.Now().Add(time.Second).UnixMilli()
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"three"}`))
	if got := string(a.entities["plan-aaa"].Fields["name"]); got != `"three"` {
		t.Fatal("a wrong clock blocks later edits, got", got)
	}
}

func TestSharingAndRevoking(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`), f.op("child", "plan-aaa", "child-ada", `{"name":"Ada"}`),
		f.op("plan", "plan-priv", "plan-priv", `{"name":"Secret"}`))
	b.sync()
	b.want()

	f.join(a, b, "plan-aaa", Editor)
	b.push(f.op("child", "plan-aaa", "child-bo", `{"name":"Bo"}`))
	b.want("plan-aaa", "child-ada", "child-bo")
	if n := b.scopes["plan-aaa"].Members; n != 2 {
		t.Error("members:", n)
	}
	b.wantRejected(RejectedForbidden, f.op("plan", "plan-aaa", "plan-aaa", `{"deleted":true}`))

	_, err := f.SetMemberRole(f.Context(), a.user, "plan-aaa", b.user, Viewer)
	f.must(err)
	b.wantRejected(RejectedForbidden, f.op("child", "plan-aaa", "child-bo", `{"birthDate":"2026-04-01"}`))
	b.want("plan-aaa", "child-ada", "child-bo")

	affected, err := f.RemoveMember(f.Context(), a.user, "plan-aaa", b.user)
	f.must(err)
	if !slices.Contains(affected, b.user) || !slices.Contains(affected, a.user) {
		t.Error("not everyone is told about the change:", affected)
	}
	a.push(f.op("child", "plan-aaa", "child-cy", `{"name":"Cy"}`))
	b.sync()
	b.want()
	b.wantRejected(RejectedForbidden, f.op("child", "plan-aaa", "child-bo", `{"birthDate":"2026-04-01"}`))

	// Getting access back brings everything, not just what is new.
	f.join(a, b, "plan-aaa", Viewer)
	b.sync()
	b.want("plan-aaa", "child-ada", "child-bo", "child-cy")
}

func TestDeletingAScope(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`), f.op("child", "plan-aaa", "child-ada", `{"name":"Ada"}`))
	f.join(a, b, "plan-aaa", Editor)
	b.sync()
	b.want("plan-aaa", "child-ada")

	_, affected, err := f.Sync(f.Context(), a.user, SyncRequest{Ops: []Op{f.op("plan", "plan-aaa", "plan-aaa", `{"deleted":true}`)}})
	f.must(err)
	if !slices.Contains(affected, b.user) {
		t.Error("bert isn't told")
	}
	b.sync()
	b.want()
	a.wantRejected(RejectedForbidden, f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Back"}`))
}

func TestInvites(t *testing.T) {
	f := newFixture(t)
	ctx := f.Context()
	a, b, c := f.user("anna"), f.user("bert"), f.user("cleo")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`))

	_, err := f.CreateInvite(ctx, b.user, "plan-aaa", Editor)
	f.wantErr(err, ErrNotFound)
	token, err := f.CreateInvite(ctx, a.user, "plan-aaa", Editor)
	f.must(err)
	p, err := f.PreviewInvite(ctx, token)
	f.must(err)
	if want := (InvitePreview{Scope: "plan-aaa", Type: "plan", Name: "Family", Role: Editor, InvitedBy: "anna"}); p != want {
		t.Errorf("got %+v", p)
	}
	// Opening your own link doesn't use it up or change your role.
	_, _, err = f.AcceptInvite(ctx, a.user, token)
	f.must(err)
	_, _, err = f.AcceptInvite(ctx, b.user, token)
	f.must(err)
	_, _, err = f.AcceptInvite(ctx, c.user, token)
	f.wantErr(err, ErrNotFound)
	_, err = f.CreateInvite(ctx, b.user, "plan-aaa", Owner)
	f.wantErr(err, ErrForbidden)

	token, err = f.CreateInvite(ctx, a.user, "plan-aaa", Editor)
	f.must(err)
	sharing, err := f.Sharing(ctx, a.user, "plan-aaa")
	f.must(err)
	if len(sharing.Members) != 2 || len(sharing.Invites) != 1 {
		t.Fatalf("got %+v", sharing)
	}
	if s, err := f.Sharing(ctx, b.user, "plan-aaa"); err != nil || len(s.Invites) != 0 {
		t.Errorf("an editor sees invites: %+v %v", s, err)
	}
	f.must(f.DeleteInvite(ctx, a.user, "plan-aaa", sharing.Invites[0].ID))
	_, err = f.PreviewInvite(ctx, token)
	f.wantErr(err, ErrNotFound)

	token, err = f.CreateInvite(ctx, a.user, "plan-aaa", Editor)
	f.must(err)
	f.now = func() time.Time { return time.Now().Add(inviteTTL + time.Second) }
	_, _, err = f.AcceptInvite(ctx, c.user, token)
	f.wantErr(err, ErrNotFound)
}

func TestInviteStopsWorkingWithItsMaker(t *testing.T) {
	f := newFixture(t)
	a, b, c := f.user("anna"), f.user("bert"), f.user("cleo")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`))
	f.join(a, b, "plan-aaa", Owner)
	token, err := f.CreateInvite(f.Context(), b.user, "plan-aaa", Editor)
	f.must(err)
	_, err = f.RemoveMember(f.Context(), a.user, "plan-aaa", b.user)
	f.must(err)
	_, _, err = f.AcceptInvite(f.Context(), c.user, token)
	f.wantErr(err, ErrNotFound)
}

func TestLastOwnerStays(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`))
	f.join(a, b, "plan-aaa", Editor)
	_, err := f.RemoveMember(f.Context(), a.user, "plan-aaa", a.user)
	f.wantErr(err, ErrLastOwner)
	_, err = f.SetMemberRole(f.Context(), a.user, "plan-aaa", a.user, Editor)
	f.wantErr(err, ErrLastOwner)
	_, err = f.SetMemberRole(f.Context(), a.user, "plan-aaa", b.user, Owner)
	f.must(err)
	_, err = f.RemoveMember(f.Context(), a.user, "plan-aaa", a.user)
	f.must(err)
}

func TestRestoredBackupResetsDevices(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	a.push(f.op("plan", "plan-aaa", "plan-aaa", `{"name":"Family"}`))
	a.cursors["plan-aaa"] = 1000
	a.entities["child-gone"] = Entity{ID: "child-gone", Scope: "plan-aaa"}
	a.sync()
	a.want("plan-aaa")
}

func TestSessions(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	token, err := f.CreateSession(f.Context(), a.user, time.Hour)
	f.must(err)
	u, _, err := f.Session(f.Context(), token)
	f.must(err)
	if u.ID != a.user || u.Name != "anna" {
		t.Fatalf("got %+v", u)
	}
	_, _, err = f.Session(f.Context(), strings.ToLower(token))
	f.wantErr(err, ErrNotFound)
	f.now = func() time.Time { return time.Now().Add(2 * time.Hour) }
	_, _, err = f.Session(f.Context(), token)
	f.wantErr(err, ErrNotFound)
	f.now = time.Now
	f.must(f.DeleteSession(f.Context(), token))
	_, _, err = f.Session(f.Context(), token)
	f.wantErr(err, ErrNotFound)
}

func TestRestoreWithReusedSequence(t *testing.T) {
	f := newFixture(t)
	d := f.user("anna")
	const plan = "plan-abc-1"
	d.push(f.op("plan", plan, plan, `{"name":"Family"}`))
	backup := t.TempDir() + "/snapshot.db"
	f.must(Backup(f.Context(), f.path, backup))
	d.push(f.op("child", plan, "child-eva", `{"name":"Eva"}`))
	other := f.device(d.user)
	other.sync()
	f.must(f.Store.Close())
	restored, err := Open(backup)
	f.must(err)
	f.Store = restored
	// A different device makes the first change after the restore.
	fresh := f.device(d.user)
	fresh.push(f.op("child", plan, "child-fia", `{"name":"Fia"}`))
	fresh.want(plan, "child-fia")
	d.sync()
	d.sync()
	d.want(plan, "child-fia")
	// Also cover a server that has moved past the stale cursor. A device
	// carrying an unsent local change should keep it while rebuilding its view.
	fresh.push(f.op("child", plan, "child-gus", `{"name":"Gus"}`))
	other.push(f.op("child", plan, "child-ada", `{"name":"Ada"}`))
	other.want(plan, "child-fia", "child-gus", "child-ada")
	fresh.sync()
	fresh.want(plan, "child-fia", "child-gus", "child-ada")
}

func TestSyncCursorsAreOpaqueAndReusable(t *testing.T) {
	f := newFixture(t)
	d := f.user("anna")
	const plan = "plan-abc-1"
	d.push(f.op("plan", plan, plan, `{"name":"Family"}`))
	cursor := d.cursors[plan]
	if cursor < 1<<52 || cursor >= 1<<53 {
		t.Fatalf("cursor %d is outside the safe range", cursor)
	}
	again, _, err := f.Sync(f.Context(), d.user, SyncRequest{Cursors: d.cursors})
	f.must(err)
	if len(again.Changes) != 0 || again.Scopes[0].Reset || again.Scopes[0].Cursor != cursor {
		t.Fatalf("an unchanged plan sent a new snapshot: %+v", again)
	}
	// Before the upgrade this device would have the raw sequence number 1.
	d.cursors[plan] = 1
	d.entities["child-gone"] = Entity{ID: "child-gone", Scope: plan}
	d.sync()
	d.want(plan)
	if !d.scopes[plan].Reset {
		t.Error("an unrecognized old cursor needs a full snapshot")
	}
	// An old cursor can be discarded safely once new changes arrive.
	f.now = func() time.Time { return time.Now().Add(91 * 24 * time.Hour) }
	other := f.device(d.user)
	other.push(f.op("child", plan, "child-gus", `{"name":"Gus"}`))
	d.sync()
	d.want(plan, "child-gus")
	if !d.scopes[plan].Reset {
		t.Error("an expired cursor needs a full snapshot")
	}
}
