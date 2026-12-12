"""Helpers for isolated PostgreSQL integration-test schemas."""
import uuid
from contextlib import contextmanager
from unittest.mock import patch

import psycopg
from psycopg import sql

from backend.app.database import database_url


@contextmanager
def isolated_postgres_schema(mode="demo"):
    schema = f"test_{uuid.uuid4().hex}"
    with psycopg.connect(database_url(), autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        environment = patch.dict(
            "os.environ",
            {"CASHFLOW_DB_SCHEMA": schema, "CASHFLOW_INIT": mode},
        )
        environment.start()
        try:
            yield schema
        finally:
            environment.stop()
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
