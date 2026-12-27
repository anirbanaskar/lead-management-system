#!/usr/bin/env python3
"""Frequent backup: Neon (primary) -> a ready-to-use copy in Postgres on the Droplet.

  lms_db.py backup     (run by lms-db-backup.timer every 5 minutes, as the lms user)

Each run keeps a dump file and rebuilds the local database from it under a temporary name,
swapping it in only after a complete restore, so a failed run leaves the last good copy.
Neon is only read. If the CRM has been failed over to the local database, the job refuses to
run, so it can never overwrite data that only exists here.
"""
import argparse
import glob
import os
import subprocess
import sys
import time
from urllib.parse import parse_qs, unquote, urlsplit, urlunsplit

CONF = "/etc/lms/backup.env"
LMS_ENV = "/etc/lms/lms.env"
BACKUP_DIR = "/srv/lms/backups"

# Privileges are restored only for the app's role; Neon's internal roles don't exist here.
DEFAULT_PRIVILEGES = """
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO crm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO crm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO crm_app;
"""

COUNTS_SQL = """
SELECT table_name || ' ' || (xpath('/row/c/text()',
         query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
  FROM information_schema.tables
 WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
 ORDER BY table_name
"""


def log(msg):
    print(f"[lms-db] {msg}", flush=True)


def die(msg):
    print(f"[lms-db] ERROR: {msg}", file=sys.stderr, flush=True)
    sys.exit(1)


def read_env(path):
    values = {}
    with open(path) as fh:
        for line in fh:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                values[key] = value.strip().strip('"')
    return values


def direct(url):
    """Neon's pooled host can't run dumps; use the direct endpoint."""
    host = urlsplit(url).hostname or ""
    if host.endswith(".neon.tech"):
        return url.replace(host, host.replace("-pooler.", ".", 1), 1)
    return url


def with_db(url, name):
    u = urlsplit(url)
    return urlunsplit((u.scheme, u.netloc, "/" + name, u.query, u.fragment))


def pg_env(url):
    """Connection settings as PG* variables, so passwords never appear in the process list."""
    u = urlsplit(url)
    host = u.hostname or "127.0.0.1"
    ssl = parse_qs(u.query).get("sslmode", ["require" if host.endswith(".neon.tech") else "prefer"])[0]
    return {
        **os.environ,
        "PGHOST": host,
        "PGPORT": str(u.port or 5432),
        "PGUSER": unquote(u.username or ""),
        "PGPASSWORD": unquote(u.password or ""),
        "PGDATABASE": u.path.lstrip("/"),
        "PGSSLMODE": ssl,
        "PGCONNECT_TIMEOUT": "30",
    }


def run(args, url=None, **kw):
    result = subprocess.run(args, env=pg_env(url) if url else None, capture_output=True, text=True, **kw)
    if result.returncode != 0:
        die(f"{args[0]} failed: {result.stderr.strip()[-800:]}")
    return result.stdout


def query(url, sql):
    return run(["psql", "-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1", "-c", sql], url).strip()


def counts(url):
    return {name: int(n) for name, n in (row.split() for row in query(url, COUNTS_SQL).split("\n"))}


def dump(url, path):
    partial = path + ".partial"
    old = os.umask(0o077)
    try:
        run(["pg_dump", "-Fc", "--no-owner", "--exclude-schema=neon_auth", "-f", partial], url)
    finally:
        os.umask(old)
    run(["pg_restore", "--list", partial])  # readable archive?
    os.replace(partial, path)


def restore_sql(path):
    """The dump as SQL, without grants for roles other than the app's."""
    sql = run(["pg_restore", "--no-owner", "-f", "-", path])
    out, in_data = [], False
    for line in sql.split("\n"):
        if in_data:
            in_data = line != "\\."
        elif line.startswith("COPY ") and line.endswith("FROM stdin;"):
            in_data = True
        elif line.startswith("ALTER DEFAULT PRIVILEGES"):
            continue
        elif line.startswith(("GRANT ", "REVOKE ")):
            if not line.endswith((" TO crm_app;", " FROM crm_app;", " FROM PUBLIC;")):
                continue
        elif line.startswith(("CREATE SCHEMA public", "COMMENT ON SCHEMA public")):
            continue
        out.append(line)
    return "\n".join(out) + DEFAULT_PRIVILEGES


def restore(path, url):
    run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", "-"], url,
        input=restore_sql(path))


def prune(directory, keep_days):
    """Keep every file from the last 24 hours, then one per day up to keep_days."""
    files = sorted(glob.glob(os.path.join(directory, "lms-*.dump")), reverse=True)  # newest first
    days_kept = set()
    for i, path in enumerate(files):
        age = time.time() - os.path.getmtime(path)
        day = os.path.basename(path)[4:12]  # lms-YYYYmmdd-HHMMSS.dump
        first_of_day = day not in days_kept
        days_kept.add(day)
        if i < 3 or age < 86400:  # always keep the newest three
            continue
        if not first_of_day or age > keep_days * 86400:
            os.remove(path)


def backup(args):
    conf = read_env(args.conf)
    local = conf.get("LOCAL_DATABASE_URL") or die("LOCAL_DATABASE_URL is not set")
    source = read_env(args.lms_env).get("DATABASE_URL", "")
    if not (urlsplit(source).hostname or "").endswith(".neon.tech"):
        die("the CRM is not on Neon (failed over?) — not overwriting the local database")
    source = direct(source)

    # Leads can never be deleted, so the copy must hold at least as many as Neon had beforehand.
    leads_before = int(query(source, "SELECT count(*) FROM leads"))
    path = os.path.join(args.dir, time.strftime("lms-%Y%m%d-%H%M%S.dump", time.gmtime()))
    dump(source, path)
    log(f"saved {path} ({os.path.getsize(path) // 1024} KB)")

    live = urlsplit(local).path.lstrip("/")
    fresh = f"{live}_new"
    admin = with_db(local, "postgres")
    query(admin, f"DROP DATABASE IF EXISTS {fresh} WITH (FORCE)")
    query(admin, f"CREATE DATABASE {fresh}")
    restore(path, with_db(local, fresh))
    copied = counts(with_db(local, fresh))
    if copied.get("leads", -1) < leads_before:
        die(f"the copy has {copied.get('leads')} leads, Neon had {leads_before} — keeping the old copy")
    query(admin, f"DROP DATABASE IF EXISTS {live} WITH (FORCE)")
    query(admin, f"ALTER DATABASE {fresh} RENAME TO {live}")
    log(f"local database '{live}' refreshed: {len(copied)} tables, {sum(copied.values())} rows, "
        f"{copied['leads']} leads, {copied.get('users')} users")
    prune(args.dir, int(conf.get("KEEP_DAYS") or 14))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["backup"])
    p.add_argument("--conf", default=CONF)
    p.add_argument("--lms-env", default=LMS_ENV)
    p.add_argument("--dir", default=BACKUP_DIR)
    backup(p.parse_args())


if __name__ == "__main__":
    main()
