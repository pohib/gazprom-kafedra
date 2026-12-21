#!/usr/bin/env python3
"""Verify the Django runtime database role cannot perform schema or role administration."""
import os
import sys
from pathlib import Path

import django
from django.db import DatabaseError, connection

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "myproject.settings")
django.setup()


def main():
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT current_user, rolsuper, rolcreatedb, rolcreaterole,
                   rolreplication, rolbypassrls
            FROM pg_roles
            WHERE rolname = current_user
            """
        )
        role = cursor.fetchone()
        if role is None:
            raise SystemExit("The current PostgreSQL role is missing from pg_roles.")
        username, *privileges = role
        if any(privileges):
            raise SystemExit(f"Runtime database role {username!r} has administrative privileges.")

        cursor.execute("SELECT COUNT(*) FROM django_migrations")
        cursor.fetchone()

        try:
            cursor.execute("CREATE TABLE public._runtime_role_privilege_probe (id integer)")
        except DatabaseError as error:
            cause = error.__cause__
            if getattr(cause, "sqlstate", None) != "42501":
                raise
        else:
            cursor.execute("DROP TABLE public._runtime_role_privilege_probe")
            raise SystemExit("Runtime database role unexpectedly has schema CREATE privileges.")

    print(f"Runtime database role {username!r}: DML-only permissions verified.")


if __name__ == "__main__":
    main()
