"""Command line interface for the ``mock-mcp`` PyPI package.

The package bundles a prebuilt Next.js standalone server (web UI + REST API + MCP endpoint)
and a bundled database seed script. By default it stores data in a zero-config SQLite file
(``~/.mock-mcp/mock-mcp.db``); PostgreSQL is still fully supported via ``DATABASE_URL``.
Users only need Python (for this CLI), Node.js at runtime and — for the default mode — nothing else.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from . import __version__

PACKAGE_DIR = Path(__file__).resolve().parent
APP_DIR = PACKAGE_DIR / "_app"
DEFAULT_PORT = 3050
DEFAULT_HOST = "127.0.0.1"
DEFAULT_ACTOR = "alex.chen@acme.com"
DEFAULT_SQLITE_PATH = Path.home() / ".mock-mcp" / "mock-mcp.db"
MIN_NODE_POSTGRES = (20, 0, 0)
MIN_NODE_SQLITE = (22, 13, 0)
DOCKER_HINT = (
    "docker run -d --name mock-mcp-pg -e POSTGRES_PASSWORD=postgres "
    "-e POSTGRES_DB=enterprise_mock -p 5432:5432 postgres:16-alpine"
)
REQUIRED_BUNDLE = (
    "server.js",
    "seed.cjs",
    "schema.sql",
    "schema.sqlite.sql",
    "stdio-bridge.mjs",
    ".next/static",
    "node_modules/next",
    "node_modules/pg",
)

DEMO_KEYS = (
    ("Full access  (Alex Chen, CTO)      ", "acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy", "all tools + API key management"),
    ("Read-only    (Priya Sharma, VP Eng)", "acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu", "96 read-only tools"),
    ("Sales assist.(James Wilson, Sales) ", "acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs", "mail, calendar, teams, chat, CRM…"),
)

_NODE_FLAGS: list[str] = []


class CliError(Exception):
    """User-facing error (printed without a traceback)."""


# ───────────────────────────── database URL helpers ─────────────────────────────

def mask_url(url: str) -> str:
    """Hide the password in a connection URL before printing it."""
    try:
        parts = urlsplit(url)
        if not parts.password:
            return url
        user = parts.username or ""
        host = parts.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        port = f":{parts.port}" if parts.port else ""
        netloc = f"{user}:***@{host}{port}" if user else f"{host}{port}"
        return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
    except Exception:
        return url


def is_postgres_url(url: str) -> bool:
    return bool(re.match(r"^postgres(ql)?://", url.strip(), re.I))


def default_sqlite_path() -> Path:
    override = (os.environ.get("MOCK_MCP_DB_PATH") or "").strip()
    if override:
        return Path(override).expanduser()
    return DEFAULT_SQLITE_PATH


def sqlite_file_from_url(url: str) -> Path | None:
    """Return the SQLite database file for a sqlite URL (None for PostgreSQL or :memory:)."""
    if is_postgres_url(url):
        return None
    s = url.strip()
    if re.match(r"^sqlite:", s, re.I):
        s = re.sub(r"^sqlite://", "", s, flags=re.I)
        s = re.sub(r"^sqlite:", "", s, flags=re.I)
    if s == ":memory:":
        return None
    if s.startswith("//") and not s.startswith("///") and os.name != "nt":
        s = s[1:]  # sqlite:////abs/path → /abs/path
    if re.match(r"^/[A-Za-z]:", s):  # sqlite:///C:/data/db.sqlite → C:/data/db.sqlite
        s = s[1:]
    return Path(s).expanduser()


def resolve_database_url(args: argparse.Namespace) -> tuple[str, bool]:
    """Return (database_url, is_zero_config_default)."""
    explicit = getattr(args, "database_url", None) or os.environ.get("DATABASE_URL")
    if explicit and explicit.strip():
        return explicit.strip(), False
    return f"sqlite://{default_sqlite_path().as_posix()}", True


def describe_database(url: str) -> str:
    if is_postgres_url(url):
        return f"PostgreSQL ({mask_url(url)})"
    f = sqlite_file_from_url(url)
    return f"SQLite ({f})" if f is not None else "SQLite (:memory:)"


# ───────────────────────────── Node.js / bundle helpers ─────────────────────────────

def find_node() -> tuple[str | None, str | None]:
    """Return (path, version string) of the Node.js binary, or (None, None)."""
    candidate = os.environ.get("MOCK_MCP_NODE") or "node"
    path = shutil.which(candidate)
    if not path:
        return None, None
    try:
        out = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:
        return path, None
    return path, out if re.match(r"^v?\d+", out) else None


def parse_version(version: str | None) -> tuple[int, int, int]:
    m = re.match(r"^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?", version or "")
    if not m:
        return (0, 0, 0)
    return (int(m.group(1)), int(m.group(2) or 0), int(m.group(3) or 0))


def node_supports_sqlite(version: str | None) -> bool:
    """node:sqlite is available without flags on Node.js >= 22.13 (and >= 23.4)."""
    major, minor, _patch = parse_version(version)
    if major >= 24:
        return True
    if major == 23:
        return minor >= 4
    if major == 22:
        return minor >= 13
    return False


def require_node(database_url: str | None = None) -> tuple[str, str]:
    """Locate Node.js and verify it satisfies the requirement of the chosen database backend."""
    global _NODE_FLAGS
    path, version = find_node()
    if not path:
        raise CliError(
            "Node.js was not found on PATH.\n"
            "The mock service runs on Node.js (the Python package bundles the app, not the Node runtime).\n"
            "Install Node.js 22 LTS or newer (https://nodejs.org, `nvm install 22`, `brew install node`, or `apt install nodejs`), then re-run."
        )
    parsed = parse_version(version)
    _NODE_FLAGS = ["--disable-warning=ExperimentalWarning"] if parsed[0] >= 22 else []
    if database_url is not None and not is_postgres_url(database_url):
        if not node_supports_sqlite(version):
            raise CliError(
                f"SQLite storage (the default database) requires Node.js >= 22.13 because it uses the built-in node:sqlite module; found {version or 'unknown'} at {path}.\n"
                "Options:\n"
                "  • Upgrade Node.js to 22 LTS (>= 22.13) or newer — recommended for the zero-config SQLite default.\n"
                "  • Or keep Node.js >= 20 and use PostgreSQL:\n"
                "      export DATABASE_URL=postgresql://user:password@host:5432/enterprise_mock\n"
                f"      (quick local PostgreSQL: {DOCKER_HINT})"
            )
    elif parsed < MIN_NODE_POSTGRES:
        raise CliError(
            f"Node.js {version or 'unknown version'} at {path} is too old — Node.js >= 20 is required for PostgreSQL mode.\n"
            "Upgrade Node.js (https://nodejs.org) and re-run."
        )
    return path, version or ""


def bundle_missing() -> list[str]:
    return [rel for rel in REQUIRED_BUNDLE if not (APP_DIR / rel).exists()]


def require_bundle() -> None:
    missing = bundle_missing()
    if missing:
        raise CliError(
            f"The packaged app bundle is incomplete ({APP_DIR}). Missing: {', '.join(missing)}.\n"
            "Reinstall the package: pip install --force-reinstall mock-mcp"
        )


def build_env(database_url: str, *, port: int = DEFAULT_PORT, host: str = DEFAULT_HOST, app_url: str | None = None, actor: str | None = DEFAULT_ACTOR) -> dict[str, str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = database_url
    env["MOCK_SCHEMA_PATH"] = str(APP_DIR / "schema.sql")
    env["PORT"] = str(port)
    env["HOSTNAME"] = host
    env["NODE_ENV"] = "production"
    if app_url:
        env["NEXT_PUBLIC_APP_URL"] = app_url
    if actor:
        env["MCP_DEFAULT_ACTOR"] = actor
    # Make sure the default SQLite location is shared by the server and the seed subprocess even on Windows.
    env.setdefault("MOCK_MCP_DB_PATH", str(default_sqlite_path()))
    return env


def run_seed(node: str, database_url: str, *, check_only: bool = False) -> subprocess.CompletedProcess:
    cmd = [node, *_NODE_FLAGS, str(APP_DIR / "seed.cjs")] + (["--check"] if check_only else [])
    env = build_env(database_url)
    if check_only:
        return subprocess.run(cmd, cwd=str(APP_DIR), env=env, text=True, capture_output=True, timeout=30)
    return subprocess.run(cmd, cwd=str(APP_DIR), env=env, text=True)


def ensure_database(node: str, database_url: str, *, auto_seed: bool = True) -> None:
    """Make sure the schema exists. Auto-create database/schema + seed demo data on first run."""
    if not is_postgres_url(database_url):
        f = sqlite_file_from_url(database_url)
        if f is not None:
            try:
                f.parent.mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                raise CliError(f"Cannot create the SQLite directory {f.parent}: {exc}. Choose another file with --database-url sqlite:///path/to/mock-mcp.db")
    try:
        res = run_seed(node, database_url, check_only=True)
    except subprocess.TimeoutExpired:
        raise CliError(f"Timed out while checking the database ({describe_database(database_url)}).")
    out = ((res.stdout or "") + (res.stderr or "")).strip()
    if res.returncode == 0:
        return
    if res.returncode == 2:
        if not auto_seed:
            raise CliError("The database is empty and --no-auto-seed was given. Run `mock-mcp seed --yes` first.")
        print("→ First run: creating the database/schema and seeding demo data (takes a few seconds)…", flush=True)
        seeded = run_seed(node, database_url, check_only=False)
        if seeded.returncode != 0:
            raise CliError(f"Could not initialise the database ({describe_database(database_url)}). Check that it is writable / reachable and try again.")
        return
    if is_postgres_url(database_url):
        raise CliError(
            f"Cannot connect to PostgreSQL at {mask_url(database_url)}.\n"
            f"  {out.replace(chr(10), chr(10) + '  ')}\n\n"
            "Hints:\n"
            f"  • Start a local PostgreSQL with Docker:\n      {DOCKER_HINT}\n"
            "  • Or pass an existing PostgreSQL (>= 14): --database-url postgresql://user:pass@host:5432/enterprise_mock\n"
            "    (the database is created automatically if the user has CREATEDB permission).\n"
            "  • Or simply unset DATABASE_URL to use the default SQLite database."
        )
    raise CliError(
        f"Cannot open the SQLite database at {describe_database(database_url)}.\n"
        f"  {out.replace(chr(10), chr(10) + '  ')}\n\n"
        "Hints:\n"
        "  • Make sure the directory is writable (default: ~/.mock-mcp/mock-mcp.db).\n"
        "  • Choose another file: mock-mcp serve --database-url sqlite:///absolute/path/to/mock-mcp.db\n"
        "  • Or use PostgreSQL: --database-url postgresql://user:pass@host:5432/enterprise_mock"
    )


def port_available(host: str, port: int) -> bool:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((host, port))
        return True
    except OSError:
        return False
    finally:
        sock.close()


def dir_size_mb(path: Path) -> float:
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return total / (1024 * 1024)


def print_banner(host: str, port: int, database_url: str, actor: str, node_version: str, is_default_db: bool) -> None:
    display_host = "localhost" if host in ("127.0.0.1", "0.0.0.0", "::") else host
    base = f"http://{display_host}:{port}"
    db_label = describe_database(database_url) + ("  · zero-config default" if is_default_db else "")
    lines = [
        "",
        f"Acme Enterprise Mock Suite v{__version__} — mock-mcp service",
        f"  Web UI / MCP Console : {base}",
        f"  MCP endpoint         : {base}/api/mcp   (header: Authorization: Bearer <api-key>)",
        f"  Database             : {db_label}",
        f"  Default actor        : {actor}   ·   Node.js {node_version}",
        "",
        "  Demo API keys (paste one on the sign-in screen, or send it as a Bearer token):",
    ]
    for label, key, scope in DEMO_KEYS:
        lines.append(f"    {label}  {key}  ({scope})")
    lines += [
        "",
        "  Next steps: open the Web UI, sign in with a demo key, and point your MCP client at the endpoint above.",
        "  Manage keys at /api-keys · Docs: https://github.com/harrytech88/mock-mcp/blob/main/docs/MCP_USAGE.md",
        "  Database: SQLite file by default (override with --database-url sqlite:///path.db or use postgresql://…) · Press Ctrl+C to stop.",
        "",
    ]
    print("\n".join(lines), flush=True)


# ───────────────────────────── commands ─────────────────────────────

def cmd_serve(args: argparse.Namespace) -> int:
    database_url, is_default_db = resolve_database_url(args)
    node, node_version = require_node(database_url)
    require_bundle()
    port, host = args.port, args.host
    app_url = args.app_url or os.environ.get("NEXT_PUBLIC_APP_URL") or f"http://localhost:{port}"
    actor = args.default_actor or os.environ.get("MCP_DEFAULT_ACTOR") or DEFAULT_ACTOR

    if not port_available(host, port):
        raise CliError(f"Port {port} on {host} is already in use. Choose another with --port <port> or stop the process using it.")

    ensure_database(node, database_url, auto_seed=not args.no_auto_seed)
    print_banner(host, port, database_url, actor, node_version, is_default_db)

    env = build_env(database_url, port=port, host=host, app_url=app_url, actor=actor)
    child = subprocess.Popen([node, *_NODE_FLAGS, str(APP_DIR / "server.js")], cwd=str(APP_DIR), env=env)

    def _forward(_signum, _frame):
        if child.poll() is None:
            child.terminate()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _forward)
        except (ValueError, OSError):
            pass

    try:
        code = child.wait()
    except KeyboardInterrupt:
        if child.poll() is None:
            child.terminate()
        code = child.wait()
    return 0 if code is None or code < 0 else code


def cmd_seed(args: argparse.Namespace) -> int:
    database_url, _ = resolve_database_url(args)
    node, _ = require_node(database_url)
    require_bundle()
    if not args.yes:
        if not sys.stdin.isatty():
            raise CliError("Refusing to reset the database in non-interactive mode. Re-run with --yes.")
        answer = input(
            "This will DROP and recreate every table in:\n"
            f"  {describe_database(database_url)}\n"
            "Continue? [y/N] "
        ).strip().lower()
        if answer not in ("y", "yes"):
            print("Aborted.")
            return 1
    print(f"→ Resetting and seeding {describe_database(database_url)} …", flush=True)
    res = run_seed(node, database_url, check_only=False)
    if res.returncode == 0:
        print("✓ Database reset and seeded. Demo API keys are unchanged (see `mock-mcp doctor`).")
    return res.returncode


def cmd_doctor(args: argparse.Namespace) -> int:
    ok = True
    print(f"mock-mcp {__version__} — environment check\n")

    missing = bundle_missing()
    if missing:
        print(f"[FAIL] App bundle incomplete at {APP_DIR} — missing: {', '.join(missing)}")
        print("       Fix: pip install --force-reinstall mock-mcp")
        ok = False
    else:
        print(f"[ OK ] App bundle: {APP_DIR} ({dir_size_mb(APP_DIR):.1f} MB)")

    database_url, is_default_db = resolve_database_url(args)
    sqlite_mode = not is_postgres_url(database_url)
    print(f"[INFO] Database: {describe_database(database_url)}{' (zero-config default)' if is_default_db else ''}")

    node, version = find_node()
    if not node:
        print("[FAIL] Node.js not found on PATH — install Node.js 22 LTS or newer (https://nodejs.org)")
        ok = False
    elif sqlite_mode and not node_supports_sqlite(version):
        print(f"[FAIL] Node.js {version or 'unknown'} at {node} is too old for SQLite storage (needs >= 22.13, node:sqlite).")
        print("       Upgrade Node.js — or keep Node.js >= 20 and use PostgreSQL via DATABASE_URL=postgresql://…")
        ok = False
    elif not sqlite_mode and parse_version(version) < MIN_NODE_POSTGRES:
        print(f"[FAIL] Node.js {version or 'unknown'} at {node} is too old — need >= 20 for PostgreSQL mode")
        ok = False
    else:
        print(f"[ OK ] Node.js {version} ({node}) — suitable for {'SQLite' if sqlite_mode else 'PostgreSQL'} mode")

    if node and not missing and (not sqlite_mode or node_supports_sqlite(version)):
        sqlite_file = sqlite_file_from_url(database_url)
        if sqlite_mode and sqlite_file is not None and not sqlite_file.exists():
            print(f"[INFO] SQLite database not created yet ({sqlite_file}) — the first `mock-mcp serve` will create and seed it")
        else:
            try:
                res = run_seed(node, database_url, check_only=True)
                out = ((res.stdout or "") + (res.stderr or "")).strip()
                if res.returncode == 0:
                    print("[ OK ] Database ready — schema present and seeded")
                elif res.returncode == 2:
                    print("[INFO] Database reachable but not initialised — the first `mock-mcp serve` will auto-seed it (or run `mock-mcp seed --yes`)")
                else:
                    print(f"[FAIL] Database check failed: {out.replace(chr(10), ' ')}")
                    if sqlite_mode:
                        print("       Check that the directory is writable, or choose another file with --database-url sqlite:///path/to/mock-mcp.db")
                    else:
                        print(f"       Start PostgreSQL with: {DOCKER_HINT}")
                    ok = False
            except subprocess.TimeoutExpired:
                print("[FAIL] Timed out while checking the database")
                ok = False

    port, host = args.port, args.host
    if port_available(host, port):
        print(f"[ OK ] Port {port} on {host} is free")
    else:
        print(f"[WARN] Port {port} on {host} is already in use — use --port to choose another (not fatal)")

    print("\nDemo API keys:")
    for label, key, scope in DEMO_KEYS:
        print(f"  {label.strip()}  {key}  ({scope})")
    print("\nResult:", "ready to run `mock-mcp serve`" if ok else "fix the [FAIL] items above")
    return 0 if ok else 1


def cmd_stdio_bridge(args: argparse.Namespace) -> int:
    node, _ = require_node(None)
    bridge = APP_DIR / "stdio-bridge.mjs"
    if not bridge.exists():
        raise CliError("The MCP stdio bridge is missing from the package bundle. Reinstall: pip install --force-reinstall mock-mcp")
    env = os.environ.copy()
    if args.url:
        env["MCP_URL"] = args.url
    elif not env.get("MCP_URL"):
        env["MCP_URL"] = f"http://127.0.0.1:{DEFAULT_PORT}/api/mcp"
    if args.api_key:
        env["MCP_API_KEY"] = args.api_key
    proc = subprocess.Popen([node, *_NODE_FLAGS, str(bridge)], env=env)
    try:
        return proc.wait()
    except KeyboardInterrupt:
        if proc.poll() is None:
            proc.terminate()
        return 0


def cmd_version(_args: argparse.Namespace) -> int:
    app_version = __version__
    try:
        pkg = (APP_DIR / "package.json").read_text(encoding="utf-8")
        m = re.search(r'"version"\s*:\s*"([^"]+)"', pkg)
        if m:
            app_version = m.group(1)
    except OSError:
        pass
    print(f"mock-mcp {__version__} (app bundle {app_version})")
    return 0


# ───────────────────────────── argparse ─────────────────────────────

def build_parser() -> argparse.ArgumentParser:
    env_port = int(os.environ.get("PORT", DEFAULT_PORT))
    db_help = (
        "Database URL: sqlite:///path/to/file.db (default) or postgresql://user:pass@host:5432/enterprise_mock. "
        "Defaults to $DATABASE_URL, else SQLite at ~/.mock-mcp/mock-mcp.db (or $MOCK_MCP_DB_PATH)."
    )
    parser = argparse.ArgumentParser(
        prog="mock-mcp",
        description=(
            "Acme Enterprise Mock Suite as a local service: mock Mail, Jira, SharePoint, Calendar + Teams, "
            "Slack, Confluence, ServiceNow, Workday, Training, Room Booking, Competency, IT Devices, Telegram, Salesforce and Okta with a web UI, REST API and an MCP server. "
            "Storage: SQLite file by default (zero-config); PostgreSQL optional via DATABASE_URL."
        ),
        epilog=(
            "Examples:\n"
            "  mock-mcp serve                          # SQLite at ~/.mock-mcp/mock-mcp.db, http://127.0.0.1:3050 (auto-seeds on first run)\n"
            "  mock-mcp serve --port 8080 --host 0.0.0.0\n"
            "  mock-mcp serve --database-url sqlite:///var/lib/mock-mcp/data.db\n"
            "  mock-mcp serve --database-url postgresql://user:pass@localhost:5432/enterprise_mock\n"
            "  mock-mcp seed --yes                     # drop + recreate schema and demo data\n"
            "  mock-mcp doctor                         # check Node.js, database and port\n"
            "  mock-mcp stdio-bridge --api-key KEY     # stdio bridge for stdio-only MCP clients\n"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--version", "-V", action="version", version=f"mock-mcp {__version__}")
    sub = parser.add_subparsers(dest="command", metavar="command")

    p_serve = sub.add_parser("serve", help="Start the mock service (default command)")
    p_serve.add_argument("--port", "-p", type=int, default=env_port, help=f"HTTP port (default: $PORT or {DEFAULT_PORT})")
    p_serve.add_argument("--host", default=os.environ.get("HOST", DEFAULT_HOST), help=f"Bind address (default: $HOST or {DEFAULT_HOST}; use 0.0.0.0 to expose on the network)")
    p_serve.add_argument("--database-url", default=None, help=db_help)
    p_serve.add_argument("--app-url", default=None, help="Public base URL used for Teams meeting links (default: http://localhost:<port>)")
    p_serve.add_argument("--default-actor", default=None, help=f"Fallback acting user (default: $MCP_DEFAULT_ACTOR or {DEFAULT_ACTOR})")
    p_serve.add_argument("--no-auto-seed", action="store_true", help="Do not auto-create/seed an empty database on first run")
    p_serve.set_defaults(func=cmd_serve)

    p_seed = sub.add_parser("seed", help="Drop all tables, recreate the schema and seed demo data")
    p_seed.add_argument("--database-url", default=None, help=db_help)
    p_seed.add_argument("--yes", "-y", action="store_true", help="Confirm the destructive reset (required in non-interactive shells)")
    p_seed.set_defaults(func=cmd_seed)

    p_doctor = sub.add_parser("doctor", help="Check Node.js, app bundle, database and port availability")
    p_doctor.add_argument("--database-url", default=None, help=db_help)
    p_doctor.add_argument("--port", "-p", type=int, default=env_port, help=f"Port to check (default: $PORT or {DEFAULT_PORT})")
    p_doctor.add_argument("--host", default=os.environ.get("HOST", DEFAULT_HOST), help="Host to check")
    p_doctor.set_defaults(func=cmd_doctor)

    p_bridge = sub.add_parser("stdio-bridge", help="Run the MCP stdio bridge (for Claude Desktop, Cursor and other stdio-only clients)")
    p_bridge.add_argument("--url", default=None, help="MCP endpoint URL (default: $MCP_URL or http://127.0.0.1:3050/api/mcp)")
    p_bridge.add_argument("--api-key", default=None, help="API key to send as Authorization: Bearer (default: $MCP_API_KEY)")
    p_bridge.set_defaults(func=cmd_stdio_bridge)

    p_version = sub.add_parser("version", help="Print the package and app bundle versions")
    p_version.set_defaults(func=cmd_version)

    return parser


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    commands = {"serve", "seed", "doctor", "stdio-bridge", "version"}
    passthrough = {"-h", "--help", "--version", "-V"}
    # `mock-mcp --port 4000` behaves like `mock-mcp serve --port 4000`
    if not argv or (argv[0] not in commands and argv[0] not in passthrough):
        argv.insert(0, "serve")

    parser = build_parser()
    args = parser.parse_args(argv)
    func = getattr(args, "func", None)
    if func is None:
        parser.print_help()
        return 2
    try:
        return int(func(args) or 0)
    except CliError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
