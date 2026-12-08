CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
    token_sha256 TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_requests (
    request_id TEXT PRIMARY KEY,
    bill_id TEXT NOT NULL REFERENCES bills(bill_id),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
    reference TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'needs_review')),
    created_by BIGINT REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per provider transaction: the primary key is what makes duplicates count once.
CREATE TABLE IF NOT EXISTS payment_events (
    transaction_id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    amount_vnd BIGINT NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('recorded', 'amount_mismatch', 'request_closed')),
    bill_id TEXT REFERENCES bills(bill_id),
    recorded_on DATE NOT NULL
);

CREATE SEQUENCE IF NOT EXISTS payment_reference_seq;
