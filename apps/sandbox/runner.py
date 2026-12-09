"""
The sandbox: runs the owner assistant's Python jobs (spreadsheets, charts, PDFs) away from the app.

It is a separate container with no internet, no database login and no keys, reached only by the app over a
private network with SANDBOX_TOKEN. Each session (one shop's assistant) gets its own folder; when the runner
starts as root, each session also runs as its own Unix user, so sessions can't read each other's files. Every
command runs with time, memory, file-size and process limits. Idle sessions are deleted.

Standard library only, so the image needs nothing beyond the data packages the jobs use.
"""

import base64
import hashlib
import json
import os
import re
import resource
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import metadata
from pathlib import Path


def env_file(path: str) -> None:
    """Development: read SANDBOX_* settings from the repo's .env (in Docker they come from Compose)."""
    try:
        for line in Path(path).read_text().splitlines():
            m = re.match(r"\s*(SANDBOX_[A-Z_]+)\s*=\s*(.*?)\s*$", line)
            if m and m.group(2) and m.group(1) not in os.environ:
                os.environ[m.group(1)] = m.group(2).strip("'\"")
    except FileNotFoundError:
        pass


if "--env-file" in sys.argv:
    env_file(sys.argv[sys.argv.index("--env-file") + 1])

TOKEN = os.environ.get("SANDBOX_TOKEN", "")
WORK = Path(os.environ.get("SANDBOX_WORK", "/work")).resolve()
PORT = int(os.environ.get("SANDBOX_PORT", "8000"))
IDLE_SECONDS = 15 * 60
MAX_TIMEOUT = 300
DEFAULT_TIMEOUT = 120
MAX_OUTPUT = 100_000
MAX_UPLOAD = 50 * 1024 * 1024
MEMORY_BYTES = 1024 * 1024 * 1024
FILE_BYTES = 100 * 1024 * 1024
PACKAGES = ["pandas", "openpyxl", "matplotlib", "reportlab", "xlsxwriter", "pdfplumber"]
SESSION_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
AS_ROOT = os.geteuid() == 0 if hasattr(os, "geteuid") else False

if len(TOKEN) < 32:
    sys.exit("SANDBOX_TOKEN must be set (at least 32 characters). Make one with: openssl rand -base64 32")

WORK.mkdir(parents=True, exist_ok=True)
touched: dict[str, float] = {}
lock = threading.Lock()


def uid_for(session: str) -> int:
    """A stable, unprivileged user id per session, so sessions are walled off from each other."""
    return 20000 + int(hashlib.sha256(session.encode()).hexdigest(), 16) % 40000


def session_dir(session: str, create: bool = False) -> Path | None:
    if not SESSION_ID.match(session):
        return None
    path = WORK / session
    if create and not path.exists():
        path.mkdir(mode=0o700)
        for sub in ("data", "out"):
            (path / sub).mkdir(mode=0o700)
        if AS_ROOT:
            uid = uid_for(session)
            for p in (path, path / "data", path / "out"):
                os.chown(p, uid, uid)
    if not path.exists():
        return None
    with lock:
        touched[session] = time.time()
    return path


def inside(base: Path, relative: str) -> Path | None:
    """A path under the session folder, or None for anything that would leave it."""
    target = (base / relative).resolve()
    return target if target == base or base in target.parents else None


def limits(timeout: int, uid: int | None):
    def apply() -> None:
        os.setsid()
        resource.setrlimit(resource.RLIMIT_CPU, (timeout + 5, timeout + 5))
        resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_BYTES, FILE_BYTES))
        resource.setrlimit(resource.RLIMIT_NOFILE, (256, 256))
        if sys.platform != "darwin":
            resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
            resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
        if uid is not None:
            os.setgroups([])
            os.setgid(uid)
            os.setuid(uid)

    return apply


def run(session: str, base: Path, body: dict) -> dict:
    command = str(body.get("command", ""))
    args = [str(a) for a in body.get("args") or []]
    if not command:
        return {"error": "No command"}
    line = command + ("".join(" " + shlex.quote(a) for a in args))
    cwd = inside(base, str(body.get("cwd") or ".")) or base
    timeout = max(1, min(int(body.get("timeoutMs") or DEFAULT_TIMEOUT * 1000) // 1000, MAX_TIMEOUT))
    env = {
        # The runner's own Python first, so jobs get the same packages it reports.
        "PATH": f"{Path(sys.executable).parent}:/usr/local/bin:/usr/bin:/bin",
        "HOME": str(base),
        "LANG": "C.UTF-8",
        "MPLBACKEND": "Agg",
        "MPLCONFIGDIR": str(base / ".mpl"),
        "PYTHONDONTWRITEBYTECODE": "1",
        "TMPDIR": str(base),
    }
    for key, value in (body.get("env") or {}).items():
        if re.match(r"^[A-Z_][A-Z0-9_]*$", str(key)) and key not in ("PATH", "HOME", "LD_PRELOAD"):
            env[key] = str(value)
    started = time.time()
    proc = subprocess.Popen(
        ["/bin/sh", "-c", line],
        cwd=cwd,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        preexec_fn=limits(timeout, uid_for(session) if AS_ROOT else None),
    )
    timed_out = False
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        os.killpg(proc.pid, signal.SIGKILL)
        out, err = proc.communicate()
    return {
        "exitCode": proc.returncode if not timed_out else 124,
        "stdout": out[:MAX_OUTPUT].decode("utf-8", "replace"),
        "stderr": (err[:MAX_OUTPUT].decode("utf-8", "replace") + ("\nStopped: took too long." if timed_out else "")),
        "timedOut": timed_out,
        "durationMs": int((time.time() - started) * 1000),
    }


def write_files(session: str, base: Path, body: dict) -> dict:
    total = 0
    for f in body.get("files") or []:
        target = inside(base, str(f.get("path", "")))
        if not target or target == base:
            return {"error": f"Not allowed: {f.get('path')}"}
        data = base64.b64decode(f.get("content", ""))
        total += len(data)
        if total > MAX_UPLOAD:
            return {"error": "Files are too big"}
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        if AS_ROOT:
            uid = uid_for(session)
            os.chown(target, uid, uid)
            for parent in target.parents:
                if parent == base:
                    break
                os.chown(parent, uid, uid)
    return {"ok": True}


def list_files(base: Path, relative: str) -> dict:
    root = inside(base, relative or ".")
    if not root or not root.exists():
        return {"files": []}
    files = []
    for p in sorted(root.rglob("*")):
        if p.is_file() and not p.is_symlink() and inside(base, str(p.relative_to(base))):
            files.append({"path": str(p.relative_to(base)), "size": p.stat().st_size})
    return {"files": files[:500]}


def read_file(base: Path, relative: str) -> dict:
    target = inside(base, relative)
    if not target or not target.is_file() or target.is_symlink():
        return {"error": "No such file"}
    if target.stat().st_size > MAX_UPLOAD:
        return {"error": "File is too big"}
    return {"content": base64.b64encode(target.read_bytes()).decode()}


def health() -> dict:
    versions = {}
    for name in PACKAGES:
        try:
            versions[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            versions[name] = None
    probe = subprocess.run([sys.executable, "-c", "print(1+1)"], capture_output=True, timeout=10)
    return {
        "ok": probe.stdout.strip() == b"2",
        "python": sys.version.split()[0],
        "packages": versions,
        "isolation": "user per session" if AS_ROOT else "folder per session",
        "sessions": len(touched),
    }


def sweep() -> None:
    """Deletes sessions nobody used for a while."""
    while True:
        time.sleep(60)
        now = time.time()
        for path in WORK.iterdir() if WORK.exists() else []:
            last = touched.get(path.name, path.stat().st_mtime)
            if now - last > IDLE_SECONDS:
                shutil.rmtree(path, ignore_errors=True)
                with lock:
                    touched.pop(path.name, None)


class Handler(BaseHTTPRequestHandler):
    server_version = "harbor-sandbox"

    def log_message(self, fmt, *args) -> None:  # quiet: one line per request is enough
        sys.stderr.write(f"[sandbox] {self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}\n")

    def reply(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authorized(self) -> bool:
        if self.headers.get("Authorization", "") == f"Bearer {TOKEN}":
            return True
        self.reply(401, {"error": "Unauthorized"})
        return False

    def body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_UPLOAD * 2:
            return {}
        return json.loads(self.rfile.read(length) or b"{}")

    def route(self, method: str) -> None:
        if not self.authorized():
            return
        path, _, query = self.path.partition("?")
        params = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
        parts = [p for p in path.split("/") if p]
        try:
            if parts == ["health"] and method == "GET":
                return self.reply(200, health())
            if len(parts) >= 2 and parts[0] == "sessions":
                session = parts[1]
                if len(parts) == 2 and method == "POST":
                    existed = session_dir(session) is not None
                    base = session_dir(session, create=True)
                    if not base:
                        return self.reply(400, {"error": "Bad session id"})
                    return self.reply(200, {"outcome": "connected" if existed else "created"})
                base = session_dir(session)
                if not base:
                    return self.reply(404, {"error": "No such session"})
                action = parts[2] if len(parts) > 2 else ""
                if method == "DELETE" and not action:
                    shutil.rmtree(base, ignore_errors=True)
                    with lock:
                        touched.pop(session, None)
                    return self.reply(200, {"ok": True})
                if action == "exec" and method == "POST":
                    return self.reply(200, run(session, base, self.body()))
                if action == "files" and method == "PUT":
                    return self.reply(200, write_files(session, base, self.body()))
                if action == "files" and method == "GET":
                    from urllib.parse import unquote

                    if "path" in params:
                        return self.reply(200, read_file(base, unquote(params["path"])))
                    return self.reply(200, list_files(base, unquote(params.get("dir", "."))))
            self.reply(404, {"error": "Not found"})
        except Exception as err:  # a bad job must never take the runner down
            self.reply(500, {"error": str(err)[:300]})

    def do_GET(self) -> None:
        self.route("GET")

    def do_POST(self) -> None:
        self.route("POST")

    def do_PUT(self) -> None:
        self.route("PUT")

    def do_DELETE(self) -> None:
        self.route("DELETE")


if __name__ == "__main__":
    threading.Thread(target=sweep, daemon=True).start()
    host = os.environ.get("SANDBOX_HOST", "0.0.0.0")
    print(f"[sandbox] listening on {host}:{PORT}, work in {WORK}, isolation: {health()['isolation']}", flush=True)
    ThreadingHTTPServer((host, PORT), Handler).serve_forever()
