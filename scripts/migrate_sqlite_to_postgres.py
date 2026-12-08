"""Back up and import the legacy SQLite ledger into the configured PostgreSQL database."""
import argparse
import hashlib
import os
import sqlite3
import sys
from contextlib import closing
from datetime import date, datetime
from pathlib import Path

from psycopg import OperationalError, sql

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.database import connect, execute_many


TABLES = (
    "accounts",
    "products",
    "bills",
    "stock_movements",
    "sales_history",
    "purchase_history",
    "promises",
)
DATE_COLUMNS = {
    "bills": {"due_date"},
    "promises": {"due_date"},
    "stock_movements": {"moved_on"},
    "sales_history": {"sale_on"},
    "purchase_history": {"ordered_on", "received_on"},
}
IDENTITY_TABLES = ("stock_movements", "sales_history", "purchase_history")
DATA_TABLES = ("products", "bills", "promises", "stock_movements", "sales_history", "purchase_history")


def create_backup(source: Path) -> Path:
    backup_dir = ROOT / "data" / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup = backup_dir / f"cashflow-sqlite-pre-postgres-{stamp}.sqlite3"
    with closing(sqlite3.connect(source)) as source_db, closing(sqlite3.connect(backup)) as backup_db:
        source_db.backup(backup_db)
    with closing(sqlite3.connect(backup)) as backup_db:
        integrity = backup_db.execute("PRAGMA integrity_check").fetchone()[0]
    if integrity != "ok":
        backup.unlink(missing_ok=True)
        raise RuntimeError(f"SQLite backup integrity check failed: {integrity}")
    return backup


def sqlite_value(table: str, column: str, value):
    if value is not None and column in DATE_COLUMNS.get(table, set()):
        return date.fromisoformat(value)
    return value


def migrate(source: Path) -> None:
    if not source.is_file():
        raise FileNotFoundError(f"SQLite source database does not exist: {source}")

    backup = create_backup(source)
    hasher = hashlib.sha256()
    with backup.open("rb") as source_file:
        for chunk in iter(lambda: source_file.read(1024 * 1024), b""):
            hasher.update(chunk)
    digest = hasher.hexdigest()
    print(f"SQLite backup created and verified: {backup}")

    # Ensure a new PostgreSQL database is created empty before copying the legacy rows.
    os.environ["CASHFLOW_INIT"] = "empty"
    with closing(sqlite3.connect(backup)) as source_db:
        source_tables = {
            row[0]
            for row in source_db.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        source_rows = {
            table: source_db.execute(f'SELECT * FROM "{table}"').fetchall()
            for table in TABLES
            if table in source_tables
        }
        source_columns = {
            table: [
                column[1]
                for column in source_db.execute(f'PRAGMA table_info("{table}")').fetchall()
            ]
            for table in source_rows
        }
        source_mode_row = (
            source_db.execute("SELECT mode FROM ai03_schema WHERE version = 1").fetchone()
            if "ai03_schema" in source_tables
            else None
        )

    try:
        connection = connect()
    except OperationalError as error:
        raise SystemExit(
            "Could not authenticate to PostgreSQL. The Compose database is using a "
            "persistent volume, so changing POSTGRES_PASSWORD in compose.yaml does not "
            "change the password of an already-created database role. Set DATABASE_URL "
            "in backend/.env to the credentials for this database. If the local database "
            "is the Compose database and you want to keep its data, set its local "
            "development password with `docker compose exec -T postgres psql -U "
            "cashflow -d cashflow -c \"ALTER ROLE cashflow WITH PASSWORD "
            "'cashflow-local-only';\"`, then rerun `npm run init`. If the local database "
            "is disposable and you want to recreate it, back up any needed data first; "
            "`docker compose down -v` permanently deletes the Compose database volume."
            f"\nPostgreSQL reported: {error}"
        ) from None

    try:
        if connection.execute(
            "SELECT 1 FROM sqlite_imports WHERE source_sha256 = %s", (digest,)
        ).fetchone():
            connection.commit()
            print("This SQLite database has already been imported; no changes made.")
            return

        populated = {}
        for table in DATA_TABLES:
            count = connection.execute(
                sql.SQL("SELECT COUNT(*) AS count FROM {}").format(sql.Identifier(table))
            ).fetchone()["count"]
            if count:
                populated[table] = count
        if populated:
            raise RuntimeError(
                "PostgreSQL already contains ledger or inventory data; refusing to overwrite it: "
                + ", ".join(f"{table}={count}" for table, count in populated.items())
            )

        for table in TABLES:
            if table not in source_rows:
                continue
            columns = source_columns[table]
            if not columns:
                continue
            insert = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
                sql.Identifier(table),
                sql.SQL(", ").join(map(sql.Identifier, columns)),
                sql.SQL(", ").join(sql.Placeholder() for _ in columns),
            )
            if table == "accounts":
                insert += sql.SQL(
                    " ON CONFLICT (id) DO UPDATE SET balance_vnd = EXCLUDED.balance_vnd"
                )
            values = [
                tuple(sqlite_value(table, column, value) for column, value in zip(columns, row))
                for row in source_rows[table]
            ]
            if values:
                execute_many(connection, insert, values)

        for table in IDENTITY_TABLES:
            if table in source_rows and "id" in source_columns[table]:
                connection.execute(
                    sql.SQL(
                        """
                        SELECT setval(
                            pg_get_serial_sequence(%s, 'id'),
                            COALESCE((SELECT MAX(id) FROM {}), 1),
                            EXISTS (SELECT 1 FROM {})
                        )
                        """
                    ).format(sql.Identifier(table), sql.Identifier(table)),
                    (table,),
                )

        connection.execute(
            "UPDATE ai03_schema SET mode = %s WHERE version = 1",
            (source_mode_row[0] if source_mode_row else "existing",),
        )
        connection.execute("INSERT INTO sqlite_imports (source_sha256) VALUES (%s)", (digest,))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()

    print("SQLite records imported into PostgreSQL.")
    for table, rows in source_rows.items():
        print(f"  {table}: {len(rows)} rows")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        type=Path,
        default=ROOT / "data" / "cashflow.sqlite3",
        help="legacy SQLite database path (default: data/cashflow.sqlite3)",
    )
    args = parser.parse_args()
    migrate(args.source.resolve())


if __name__ == "__main__":
    main()
