-- Lark Account, Lark Sync, and Lark Friends minimal PostgreSQL schema

CREATE TABLE IF NOT EXISTS accounts (
    account_id      UUID PRIMARY KEY,
    email_hash      TEXT NOT NULL UNIQUE,
    email_masked    TEXT NOT NULL,
    password_hash   TEXT,
    username        TEXT NOT NULL UNIQUE,
    username_lower  TEXT NOT NULL UNIQUE,
    display_name    TEXT NOT NULL,
    bird_avatar     TEXT NOT NULL DEFAULT 'classic',
    username_changed_at TIMESTAMPTZ,
    allow_friend_requests BOOLEAN NOT NULL DEFAULT TRUE,
    share_presence        BOOLEAN NOT NULL DEFAULT FALSE,
    allow_collab_invites  BOOLEAN NOT NULL DEFAULT TRUE,
    allow_join_requests   BOOLEAN NOT NULL DEFAULT TRUE,
    dnd_suppress_notifications BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_links (
    provider        TEXT NOT NULL,
    provider_sub    TEXT NOT NULL,
    account_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, provider_sub)
);

CREATE TABLE IF NOT EXISTS devices (
    device_id       TEXT NOT NULL,
    account_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    device_name     TEXT NOT NULL,
    device_os       TEXT NOT NULL,
    last_sync_at    TIMESTAMPTZ,
    last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at      TIMESTAMPTZ,
    PRIMARY KEY (account_id, device_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash      TEXT PRIMARY KEY,
    refresh_hash    TEXT NOT NULL UNIQUE,
    account_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    device_id       TEXT NOT NULL,
    expires_at      TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);

CREATE TABLE IF NOT EXISTS pkce_codes (
    code_hash       TEXT PRIMARY KEY,
    account_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    code_challenge  TEXT NOT NULL,
    redirect_uri    TEXT NOT NULL,
    expires_at      TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_configs (
    account_id      UUID PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    revision        BIGINT NOT NULL DEFAULT 0,
    schema_version  INT NOT NULL DEFAULT 1,
    payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sync_revisions (
    account_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    revision        BIGINT NOT NULL,
    device_id       TEXT NOT NULL,
    payload         JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_id, revision)
);

CREATE TABLE IF NOT EXISTS friendships (
    account_a       UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    account_b       UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_a, account_b),
    CHECK (account_a < account_b)
);

CREATE TABLE IF NOT EXISTS friend_requests (
    request_id      UUID PRIMARY KEY,
    from_account_id UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    to_account_id   UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (from_account_id, to_account_id)
);

CREATE TABLE IF NOT EXISTS blocked_accounts (
    blocker_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    blocked_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS presence (
    account_id      UUID PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    status          TEXT NOT NULL DEFAULT 'offline',
    hosting_open    BOOLEAN NOT NULL DEFAULT FALSE,
    session_name    TEXT NOT NULL DEFAULT '',
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collab_invitations (
    invite_id            UUID PRIMARY KEY,
    kind                 TEXT NOT NULL, -- 'invite' | 'join_request'
    from_account_id      UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    to_account_id        UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    session_id           TEXT NOT NULL DEFAULT '',
    session_name         TEXT NOT NULL DEFAULT '',
    invitation_token     TEXT NOT NULL DEFAULT '',
    status               TEXT NOT NULL DEFAULT 'pending',
    expires_at           TIMESTAMPTZ NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS abuse_reports (
    report_id       UUID PRIMARY KEY,
    reporter_id     UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    target_id       UUID NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    reason          TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
