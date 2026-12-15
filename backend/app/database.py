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
    connection.execute("PRAGMA busy_timeout = 5000")
    try:
        initialize(connection)
    except Exception:
        connection.rollback()
        connection.close()
        raise
    return connection


def initialize(connection: sqlite3.Connection) -> None:
    def tables():
        return {row[0] for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}

    def ready():
        return "ai03_schema" in tables() and connection.execute(
            "SELECT 1 FROM ai03_schema WHERE version=1").fetchone()

    if ready():
        return
    connection.execute("BEGIN IMMEDIATE")
    if ready():
        connection.commit()
        return
    previous = tables()
    if previous and not {"accounts", "bills", "promises"}.issubset(previous):
        raise RuntimeError("Unsupported ledger schema. Use a separate CASHFLOW_DB_PATH.")
    schema = """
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
    # executescript commits prior work, so execute DDL individually under the lock.
    schema += Path(__file__).with_name("inventory.sql").read_text(encoding="utf8")
    for statement in schema.split(";"):
        if statement.strip():
            connection.execute(statement)
    for table, fields in {
        "products": "sku unit_cost_vnd safety_stock target_stock",
        "stock_movements": "sku quantity direction moved_on source_type source_id",
        "sales_history": "sku quantity sale_on",
        "purchase_history": "sku ordered_on received_on",
    }.items():
        columns = {r[1] for r in connection.execute(f"PRAGMA table_info({table})")}
        if not set(fields.split()) <= columns:
            raise RuntimeError(f"Incompatible {table} schema. Migration cancelled.")
    connection.execute("CREATE TABLE ai03_schema (version INTEGER PRIMARY KEY, mode TEXT NOT NULL)")
    mode = "existing" if previous else os.getenv("CASHFLOW_INIT", "empty")
    if not previous:
        if mode not in {"demo", "empty"}:
            raise ValueError("CASHFLOW_INIT must be demo or empty")
        connection.execute("INSERT INTO accounts VALUES (1, ?)", (30000000 if mode == "demo" else 0,))
        if mode == "demo":
            seed_demo(connection)
    connection.execute("INSERT INTO ai03_schema VALUES (1,?)", (mode,))
    connection.commit()


def seed_demo(connection):
    from datetime import date, timedelta
    connection.execute("INSERT INTO products VALUES ('COF001','BC-COF001-893','Coffee',1200000,4,25)")
    connection.executemany(
        "INSERT INTO stock_movements(sku,direction,quantity,source_type,source_id,moved_on) "
        "VALUES ('COF001',?,?,?,?,?)",
        [('IN',28,'OPENING','OPEN-01','2026-11-01'), ('OUT',15,'ORDER_FULFILL','ORD-001','2026-12-10')])
    connection.executemany("INSERT INTO sales_history(sku,sale_on,quantity) VALUES ('COF001',?,5)",
                           [((date(2026,12,10)-timedelta(days=i)).isoformat(),) for i in range(14)])
    connection.executemany(
        "INSERT INTO purchase_history(sku,po_code,ordered_on,received_on) VALUES ('COF001',?,'2026-11-10',?)",
        [(f"PO-{n}",f"2026-11-{10+n}") for n in (2,3,4)])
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
