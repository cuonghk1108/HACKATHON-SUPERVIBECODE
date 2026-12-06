"""SQLite persistence for the demo cash-flow ledger."""
import os
import sqlite3
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATABASE = ROOT / "data" / "cashflow.sqlite3"


def connect() -> sqlite3.Connection:
    configured_path = os.environ.get("CASHFLOW_DB_PATH")
    database_path = Path(configured_path) if configured_path else DEFAULT_DATABASE
    if str(database_path) != ":memory:":
        database_path.parent.mkdir(parents=True, exist_ok=True)

    connection = sqlite3.connect(str(database_path))
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    initialize(connection)
    return connection


def initialize(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS accounts (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            balance_vnd INTEGER NOT NULL CHECK (balance_vnd >= 0)
        );
        CREATE TABLE IF NOT EXISTS bills (
            bill_id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            direction TEXT NOT NULL CHECK (direction IN ('receivable', 'payable')),
            amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
            due_date TEXT,
            status TEXT NOT NULL DEFAULT 'unpaid'
                CHECK (status IN ('unpaid', 'paid')),
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS promises (
            promise_id TEXT PRIMARY KEY,
            bill_id TEXT NOT NULL REFERENCES bills(bill_id),
            amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
            due_date TEXT,
            status TEXT NOT NULL CHECK (status IN ('scheduled', 'pending_review')),
            source_message TEXT,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bills_direction_status
            ON bills(direction, status);
        CREATE INDEX IF NOT EXISTS idx_promises_status_due_date
            ON promises(status, due_date);
        """
    )
    connection.execute(
        "INSERT OR IGNORE INTO accounts (id, balance_vnd) VALUES (1, 30000000)"
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO bills
            (bill_id, title, direction, amount_vnd, due_date, created_at)
        VALUES
            ('INV-001', 'Customer invoice', 'receivable', 45000000, NULL, '2026-12-07T00:00:00+07:00'),
            ('PAY-001', 'Unpaid supplier invoice', 'payable', 60000000, '2026-12-12', '2026-12-07T00:00:00+07:00')
        """
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO promises
            (promise_id, bill_id, amount_vnd, due_date, status, source_message, created_at)
        VALUES
            ('PROM-001', 'INV-001', 20000000, '2026-12-11', 'scheduled',
             'Customer promises 20 million VND on Friday.', '2026-12-07T00:00:00+07:00'),
            ('PROM-002', 'INV-001', 25000000, NULL, 'pending_review',
             'The remaining amount will be paid next week.', '2026-12-07T00:00:00+07:00')
        """
    )
    connection.commit()


def get_connection():
    connection = connect()
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()
