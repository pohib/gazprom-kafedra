#!/usr/bin/env python3
"""Fail deployment if the Django runtime database role has elevated privileges."""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "myproject.settings")

import django

django.setup()

from django.conf import settings
from django.db import DatabaseError, connection


def main():
    expected_user = settings.DATABASES["default"]["USER"]
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT
                current_user,
                role.rolsuper,
                role.rolcreatedb,
                role.rolcreaterole,
                role.rolreplication,
                role.rolbypassrls,
                role.rolinherit,
                has_database_privilege(current_user, current_database(), 'CONNECT'),
                has_database_privilege(current_user, current_database(), 'CREATE'),
                has_database_privilege(current_user, current_database(), 'TEMP'),
                has_schema_privilege(current_user, 'public', 'USAGE'),
                has_schema_privilege(current_user, 'public', 'CREATE'),
                EXISTS (
                    SELECT 1
                    FROM pg_auth_members AS membership
                    WHERE membership.member = role.oid
                )
            FROM pg_roles AS role
            WHERE role.rolname = current_user
            """
        )
        privileges = cursor.fetchone()

    if privileges is None or privileges[0] != expected_user:
        raise SystemExit("Runtime database user does not match DATABASE_URL.")

    (
        current_user,
        is_superuser,
        can_create_database,
        can_create_roles,
        can_replicate,
        can_bypass_rls,
        inherits_roles,
        can_connect,
        can_create_in_database,
        can_create_temp,
        can_use_public_schema,
        can_create_in_public_schema,
        has_role_memberships,
    ) = privileges

    if any((
        is_superuser,
        can_create_database,
        can_create_roles,
        can_replicate,
        can_bypass_rls,
        inherits_roles,
        can_create_in_database,
        can_create_temp,
        can_create_in_public_schema,
        has_role_memberships,
    )) or not can_connect or not can_use_public_schema:
        raise SystemExit(f"Runtime database role {current_user!r} has unexpected privileges.")

    probe = f"_runtime_role_probe_{os.getpid()}"
    try:
        with connection.cursor() as cursor:
            cursor.execute(f'CREATE TABLE public."{probe}" (id integer)')
    except DatabaseError as error:
        connection.rollback()
        sqlstate = getattr(error.__cause__, "sqlstate", None) or getattr(error, "sqlstate", None)
        if sqlstate != "42501":
            raise
    else:
        with connection.cursor() as cursor:
            cursor.execute(f'DROP TABLE public."{probe}"')
        connection.commit()
        raise SystemExit("Runtime database role unexpectedly created a table.")

    print(f"Runtime database role {current_user!r} has only the expected application privileges.")


if __name__ == "__main__":
    main()
