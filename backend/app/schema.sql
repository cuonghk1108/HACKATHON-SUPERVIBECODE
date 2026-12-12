CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    balance_vnd BIGINT NOT NULL CHECK (balance_vnd >= 0)
);

CREATE TABLE IF NOT EXISTS bills (
    bill_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('receivable', 'payable')),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
    due_date DATE,
    status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS promises (
    promise_id TEXT PRIMARY KEY,
    bill_id TEXT NOT NULL REFERENCES bills(bill_id),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
    due_date DATE,
    status TEXT NOT NULL CHECK (status IN ('scheduled', 'pending_review')),
    source_message TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bills_direction_status
    ON bills(direction, status);
CREATE INDEX IF NOT EXISTS idx_promises_status_due_date
    ON promises(status, due_date);

CREATE TABLE IF NOT EXISTS ai03_schema (
    version INTEGER PRIMARY KEY,
    mode TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sqlite_imports (
    source_sha256 TEXT PRIMARY KEY,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
