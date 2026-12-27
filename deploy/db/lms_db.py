#!/usr/bin/env python3
"""Database copy jobs for the CRM: local Postgres is primary, Neon holds a backup.

  lms_db.py backup          dump the local database, keep the file, copy it into Neon
                            (run nightly by lms-db-backup.timer, as the lms user)
  lms_db.py switch          one-time, as root: copy Neon -> local, check every table's row
                            count, point the CRM at the local database, start the backups

Neon copies go into a SEPARATE database (BACKUP_DB, default lms_backup). It is built under a
temporary name and swapped in only after a complete restore, so a failed run leaves the last
good copy, and the original Neon database is never written to.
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

# Privileges are restored only for the app's role; Neon's internal roles don't exist elsewhere.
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


def set_env(path, updates):
    """Replace KEY=value lines in place, keeping the file's owner and mode."""
    with open(path) as fh:
        lines = fh.read().split("\n")
    left = dict(updates)
    for i, line in enumerate(lines):
        key = line.split("=", 1)[0]
        if key in left:
            lines[i] = f"{key}={left.pop(key)}"
    lines += [f"{k}={v}" for k, v in left.items()]
    with open(path, "w") as fh:
        fh.write("\n".join(lines))


def direct(url):
    """Neon's pooled host can't run dumps or CREATE DATABASE; use the direct endpoint."""
    u = urlsplit(url)
    host = u.hostname or ""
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
    return query(url, COUNTS_SQL).split("\n")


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
    files = sorted(glob.glob(os.path.join(directory, "lms-*.dump")))
    for path in files[:-3]:  # always keep the newest three
        if time.time() - os.path.getmtime(path) > keep_days * 86400:
            os.remove(path)


def backup(args):
    conf = read_env(args.conf)
    local = conf.get("LOCAL_DATABASE_URL") or die("LOCAL_DATABASE_URL is not set")
    if int(query(local, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")) == 0:
        die("the local database is empty — not backing up (run the switch first)")
    path = os.path.join(args.dir, time.strftime("lms-%Y%m%d-%H%M%S.dump", time.gmtime()))
    dump(local, path)
    log(f"saved {path} ({os.path.getsize(path) // 1024} KB)")
    prune(args.dir, int(conf.get("KEEP_DAYS") or 14))

    neon = conf.get("NEON_BACKUP_URL")
    if not neon:
        log("NEON_BACKUP_URL is empty — local copy only")
        return
    neon = direct(neon)
    name = conf.get("BACKUP_DB") or "lms_backup"
    original = urlsplit(neon).path.lstrip("/")
    if not name.isidentifier() or name in (original, "postgres"):
        die(f"BACKUP_DB '{name}' must be a plain name different from '{original}'")
    fresh = f"{name}_new"
    query(neon, f"DROP DATABASE IF EXISTS {fresh}")
    query(neon, f"CREATE DATABASE {fresh}")
    restore(path, with_db(neon, fresh))
    tables = len(counts(with_db(neon, fresh)))
    query(neon, f"DROP DATABASE IF EXISTS {name}")
    query(neon, f"ALTER DATABASE {fresh} RENAME TO {name}")
    log(f"Neon database '{name}' refreshed ({tables} tables)")


def service(*action):
    run(["systemctl", *action])


def healthy():
    port = read_env(LMS_ENV).get("PORT", "3000")
    for _ in range(30):
        time.sleep(2)
        r = subprocess.run(["curl", "-fsS", "--max-time", "5", f"http://127.0.0.1:{port}/api/health"],
                           capture_output=True)
        if r.returncode == 0:
            return True
    return False


def switch(args):
    if os.geteuid() != 0 and not args.no_service:
        die("run as root")
    conf = read_env(args.conf)
    env = read_env(args.lms_env)
    local = conf.get("LOCAL_DATABASE_URL") or die("LOCAL_DATABASE_URL is not set")
    source = env.get("DATABASE_URL", "")
    if not args.any_source and not (urlsplit(source).hostname or "").endswith(".neon.tech"):
        die("DATABASE_URL is not a Neon address — has the switch already happened?")
    source = direct(source)

    # Everything that could stop the copy is checked BEFORE the app is stopped.
    remote_major = int(query(source, "SHOW server_version_num")) // 10000
    local_major = int(query(local, "SHOW server_version_num")) // 10000
    if remote_major > local_major:
        die(f"Neon runs Postgres {remote_major}, this server {local_major}. "
            f"Re-run setup with PG_MAJOR={remote_major} first.")
    if query(source, "SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = current_user") != "t":
        die("the Neon role cannot bypass row-level security, so a dump would be incomplete")
    if int(query(local, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")):
        die("the local database already has tables — refusing to overwrite it")
    log(f"checks passed (Neon Postgres {remote_major} -> local {local_major})")

    stamp = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    final = os.path.join(args.dir, f"neon-final-{stamp}.dump")  # never pruned
    if not args.no_service:
        service("stop", "lms")
    switched = False
    try:
        dump(source, final)
        restore(final, local)
        before, after = counts(source), counts(local)
        if before != after:
            die("row counts differ after the copy:\n  Neon:  %s\n  local: %s" % (before, after))
        log(f"copied and verified {len(after)} tables, {sum(int(c.split()[1]) for c in after)} rows")

        saved = f"{args.lms_env}.neon-{stamp}"
        old = os.umask(0o077)
        with open(args.lms_env) as src, open(saved, "w") as dst:
            dst.write(src.read())
        os.umask(old)
        set_env(args.lms_env, {"DATABASE_URL": local, "DATABASE_SSL": "disable"})
        set_env(args.conf, {"NEON_BACKUP_URL": source})
        if not args.no_service:
            service("start", "lms")
            if not healthy():
                set_env(args.lms_env, {"DATABASE_URL": env["DATABASE_URL"],
                                       "DATABASE_SSL": env.get("DATABASE_SSL", "require")})
                die("the CRM was not healthy on the local database; settings put back")
        switched = True
    finally:
        if not switched:
            log("switch not completed — the CRM stays on Neon")
            subprocess.run(["psql", "-X", "-q", "-c",
                            "DROP SCHEMA public CASCADE; CREATE SCHEMA public"], env=pg_env(local))
        if not args.no_service:
            subprocess.run(["systemctl", "restart", "lms"])

    if not args.no_service:
        run(["chown", "-R", "lms:lms", args.dir])
        service("start", "lms-db-backup.service")
        service("enable", "--now", "lms-db-backup.timer")
    log("the CRM now uses the local database; nightly backups are on")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["backup", "switch"])
    p.add_argument("--conf", default=CONF)
    p.add_argument("--dir", default=BACKUP_DIR)
    p.add_argument("--lms-env", default=LMS_ENV)
    p.add_argument("--no-service", action="store_true", help="testing: don't touch systemd")
    p.add_argument("--any-source", action="store_true", help="testing: source need not be Neon")
    args = p.parse_args()
    (backup if args.command == "backup" else switch)(args)


if __name__ == "__main__":
    main()
