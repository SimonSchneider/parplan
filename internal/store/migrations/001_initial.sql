CREATE TABLE users (
    id         TEXT PRIMARY KEY,
    issuer     TEXT NOT NULL,
    subject    TEXT NOT NULL,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (issuer, subject)
) STRICT;

CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    -- Removing a passkey signs out the devices that used it.
    passkey_id TEXT REFERENCES passkeys (id) ON DELETE CASCADE
) STRICT;
CREATE INDEX sessions_by_passkey ON sessions (passkey_id);

-- A scope is the unit of sharing. Its id is also the id of its root entity.
CREATE TABLE scopes (
    id         TEXT PRIMARY KEY,
    type       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
) STRICT;

-- Who can use a scope. Roles are ordered: 1 viewer, 2 editor, 3 owner.
CREATE TABLE grants (
    scope_id TEXT NOT NULL REFERENCES scopes (id),
    user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role     INTEGER NOT NULL CHECK (role BETWEEN 1 AND 3),
    PRIMARY KEY (scope_id, user_id)
) STRICT;
CREATE INDEX grants_by_user ON grants (user_id);

CREATE TABLE invites (
    id         TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    scope_id   TEXT NOT NULL REFERENCES scopes (id),
    role       INTEGER NOT NULL CHECK (role BETWEEN 1 AND 3),
    created_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
) STRICT;

-- Who can use which scopes, without those that were deleted.
CREATE VIEW access AS
SELECT g.scope_id, g.user_id, g.role
FROM grants g JOIN scopes s ON s.id = g.scope_id AND s.deleted_at IS NULL;

-- All synced data. fields and stamps are JSON objects keyed by field name;
-- a stamp records when the field was last written, and by which device.
CREATE TABLE entities (
    id       TEXT PRIMARY KEY,
    type     TEXT NOT NULL,
    scope_id TEXT NOT NULL REFERENCES scopes (id),
    seq      INTEGER NOT NULL,
    deleted  INTEGER NOT NULL DEFAULT 0,
    fields   TEXT NOT NULL,
    stamps   TEXT NOT NULL
) STRICT;
CREATE INDEX entities_by_scope ON entities (scope_id, seq);

-- The last sequence number handed out. Bumped on every change to an entity.
CREATE TABLE sync_state (
    id  INTEGER PRIMARY KEY CHECK (id = 1),
    seq INTEGER NOT NULL
) STRICT;
INSERT INTO sync_state (id, seq) VALUES (1, 0);

-- Passkeys, a way to sign in without a login provider. Users who only have
-- those have the issuer "passkey", and their own id as the subject.
CREATE TABLE passkeys (
    id         TEXT PRIMARY KEY, -- chosen by the device, as base64url
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,    -- as SubjectPublicKeyInfo
    name       TEXT NOT NULL,    -- the device it was made on
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX passkeys_by_user ON passkeys (user_id);

-- What devices were asked to sign, until they answer. For new passkeys it also
-- says whose they will be, and what gives them the right to one.
CREATE TABLE passkey_challenges (
    hash       TEXT PRIMARY KEY,
    purpose    TEXT NOT NULL,
    token_hash TEXT NOT NULL, -- of the invitation or link, if it takes one
    user_id    TEXT NOT NULL, -- empty for signing in
    name       TEXT NOT NULL, -- for a new user
    expires_at INTEGER NOT NULL
) STRICT;

-- Links that let someone add a passkey to their account on another device.
CREATE TABLE passkey_links (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
) STRICT;

-- A restored database can hand out the same sequence number for a different
-- change. Give each position that a device sees a random, JSON-safe handle.
CREATE TABLE sync_cursors (
    seq INTEGER PRIMARY KEY,
    cursor INTEGER NOT NULL UNIQUE,
    issued_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sync_cursors_by_time ON sync_cursors (issued_at);
