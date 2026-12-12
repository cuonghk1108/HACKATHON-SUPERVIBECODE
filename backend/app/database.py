"""PostgreSQL persistence for the cash-flow ledger and inventory forecast."""
from collections.abc import Iterable, Sequence
import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from psycopg import sql
from psycopg.rows import dict_row


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATABASE_URL = "postgresql://cashflow:cashflow-local-only@localhost:5433/cashflow"
SCHEMA_FILES = (
    Path(__file__).with_name("schema.sql"),
    Path(__file__).with_name("inventory.sql"),
    Path(__file__).with_name("payments.sql"),
)
PAYMENT_TABLES = {"users", "sessions", "payment_requests", "payment_events"}
REQUIRED_COLUMNS = {
    "accounts": {"id", "balance_vnd"},
    "bills": {"bill_id", "title", "direction", "amount_vnd", "due_date", "status", "created_at"},
    "promises": {
        "promise_id", "bill_id", "amount_vnd", "due_date", "status", "source_message", "created_at"
    },
    "products": {"sku", "barcode", "name", "unit_cost_vnd", "safety_stock", "target_stock"},
    "stock_movements": {
        "id", "sku", "direction", "quantity", "source_type", "source_id", "moved_on"
    },
    "sales_history": {"id", "sku", "sale_on", "quantity"},
    "purchase_history": {"id", "sku", "po_code", "ordered_on", "received_on"},
}
SCHEMA_LOCK_ID = 8_641_220_831


def database_url() -> str:
    load_dotenv(ROOT / "backend" / ".env")
    return os.environ.get("DATABASE_URL", DEFAULT_DATABASE_URL)


def connect() -> psycopg.Connection:
    connection = psycopg.connect(database_url(), row_factory=dict_row)
    schema = os.environ.get("CASHFLOW_DB_SCHEMA")
    if schema:
        connection.execute(
            sql.SQL("SET search_path TO {}").format(sql.Identifier(schema))
        )
    try:
        initialize(connection)
    except Exception:
        connection.rollback()
        connection.close()
        raise
    return connection


def execute_many(
    connection: psycopg.Connection,
    query: str | sql.Composable,
    params: Iterable[Sequence[object]],
) -> None:
    with connection.cursor() as cursor:
        cursor.executemany(query, params)


def run_schema(connection: psycopg.Connection, schema_files: Iterable[Path]) -> None:
    for schema_file in schema_files:
        for statement in schema_file.read_text(encoding="utf-8").split(";"):
            if statement.strip():
                connection.execute(statement)


def initialize(connection: psycopg.Connection) -> None:
    tables = table_names(connection)
    if schema_ready(connection, tables) and PAYMENT_TABLES <= tables:
        validate_schema(connection)
        connection.commit()
        return

    connection.execute("SELECT pg_advisory_xact_lock(%s)", (SCHEMA_LOCK_ID,))
    tables = table_names(connection)
    if schema_ready(connection, tables):
        # Databases created before auth/QR only gain the new, empty tables.
        run_schema(connection, SCHEMA_FILES[-1:])
        validate_schema(connection)
        connection.commit()
        return

    previous_data = bool(tables)
    run_schema(connection, SCHEMA_FILES)

    validate_schema(connection)

    if not previous_data:
        mode = os.getenv("CASHFLOW_INIT", "empty")
        if mode not in {"demo", "empty"}:
            raise ValueError("CASHFLOW_INIT must be demo or empty")
        connection.execute(
            "INSERT INTO accounts (id, balance_vnd) VALUES (1, %s)",
            (30_000_000 if mode == "demo" else 0,),
        )
        if mode == "demo":
            seed_demo(connection)
    else:
        mode = "existing"

    connection.execute(
        "INSERT INTO ai03_schema (version, mode) VALUES (1, %s)", (mode,)
    )
    connection.commit()


def table_names(connection: psycopg.Connection) -> set[str]:
    return {
        row["table_name"]
        for row in connection.execute(
            """
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
            """
        ).fetchall()
    }


def schema_ready(connection: psycopg.Connection, tables: set[str]) -> bool:
    if "ai03_schema" not in tables:
        return False
    versions = {
        row["version"]
        for row in connection.execute("SELECT version FROM ai03_schema").fetchall()
    }
    if versions == {1}:
        return True
    if versions:
        raise RuntimeError(f"Unsupported PostgreSQL schema version: {sorted(versions)}")
    return False


def validate_schema(connection: psycopg.Connection) -> None:
    columns = connection.execute(
        """
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = current_schema()
        """
    ).fetchall()
    available = {}
    for row in columns:
        available.setdefault(row["table_name"], set()).add(row["column_name"])
    for table, required in REQUIRED_COLUMNS.items():
        if not required.issubset(available.get(table, set())):
            raise RuntimeError(f"Incompatible {table} table. Database initialization cancelled.")


def seed_demo(connection: psycopg.Connection) -> None:
    from datetime import date, timedelta

    connection.execute(
        """
        INSERT INTO products
            (sku, barcode, name, unit_cost_vnd, safety_stock, target_stock)
        VALUES ('COF001', 'BC-COF001-893', 'Coffee', 1200000, 4, 25)
        """
    )
    execute_many(
        connection,
        """
        INSERT INTO stock_movements
            (sku, direction, quantity, source_type, source_id, moved_on)
        VALUES ('COF001', %s, %s, %s, %s, %s)
        """,
        [
            ("IN", 28, "OPENING", "OPEN-01", date(2026, 11, 1)),
            ("OUT", 15, "ORDER_FULFILL", "ORD-001", date(2026, 12, 10)),
        ],
    )
    execute_many(
        connection,
        "INSERT INTO sales_history (sku, sale_on, quantity) VALUES ('COF001', %s, 5)",
        [
            (date(2026, 12, 10) - timedelta(days=offset),)
            for offset in range(14)
        ],
    )
    execute_many(
        connection,
        """
        INSERT INTO purchase_history (sku, po_code, ordered_on, received_on)
        VALUES ('COF001', %s, %s, %s)
        """,
        [
            (f"PO-{number}", date(2026, 11, 10), date(2026, 11, 10 + number))
            for number in (2, 3, 4)
        ],
    )
    execute_many(
        connection,
        """
        INSERT INTO bills
            (bill_id, title, direction, amount_vnd, due_date, created_at)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (bill_id) DO NOTHING
        """,
        [
            (
                "INV-001", "Customer invoice", "receivable", 45_000_000, None,
                "2026-12-07T00:00:00+07:00",
            ),
            (
                "PAY-001", "Unpaid supplier invoice", "payable", 60_000_000,
                date(2026, 12, 12), "2026-12-07T00:00:00+07:00",
            ),
        ],
    )
    execute_many(
        connection,
        """
        INSERT INTO promises
            (promise_id, bill_id, amount_vnd, due_date, status, source_message, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (promise_id) DO NOTHING
        """,
        [
            (
                "PROM-001", "INV-001", 20_000_000, date(2026, 12, 11), "scheduled",
                "Customer promises 20 million VND on Friday.",
                "2026-12-07T00:00:00+07:00",
            ),
            (
                "PROM-002", "INV-001", 25_000_000, None, "pending_review",
                "The remaining amount will be paid next week.",
                "2026-12-07T00:00:00+07:00",
            ),
        ],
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


def setup_database() -> None:
    connection = connect()
    connection.close()


if __name__ == "__main__":
    setup_database()
    print("PostgreSQL schema is ready.")
