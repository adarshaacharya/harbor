"""
Attacks the sandbox from a second container on its private network and fails on anything that gets through.
Run with: pnpm --filter @harbor/sandbox test:attacks (builds the image and starts it as docker-compose.yml does).
"""

import base64
import json
import os
import sys
import urllib.request

TOKEN = os.environ["T"]
BASE = "http://harbor-sbx-attack:8000"
failures = []


def call(method, path, body=None, token=TOKEN):
    req = urllib.request.Request(
        BASE + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return res.status, json.load(res)
    except urllib.error.HTTPError as err:
        return err.code, json.load(err)


def run(session, command, timeout_ms=20000):
    _, r = call("POST", f"/sessions/{session}/exec", {"command": command, "timeoutMs": timeout_ms})
    return r.get("exitCode"), (r.get("stdout", "") + r.get("stderr", ""))


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'' if ok else '  ' + detail[-200:]}")
    if not ok:
        failures.append(name)


status, _ = call("GET", "/health", token="wrong")
check("rejects a wrong token", status == 401)
_, health = call("GET", "/health")
check("health and all packages", health.get("ok") and all(health.get("packages", {}).values()), json.dumps(health))
check("one user per session", health.get("isolation") == "user per session", json.dumps(health))

call("POST", "/sessions/shopA")
call("POST", "/sessions/shopB")
call("PUT", "/sessions/shopA/files", {"files": [{"path": "data/secret.csv", "content": base64.b64encode(b"private").decode()}]})

code, out = run("shopA", "python3 -c \"import pandas, matplotlib, openpyxl, reportlab, xlsxwriter, pdfplumber; print('ok')\"")
check("jobs can use the packages", code == 0 and "ok" in out, out)
code, out = run("shopA", "grep -E 'CapEff' /proc/self/status")
check("jobs hold no capabilities", "0000000000000000" in out, out)
code, out = run("shopB", "cat /work/shopA/data/secret.csv")
check("a session can't read another's files", code != 0 and "private" not in out, out)
code, out = run("shopB", "ls /work")
check("sessions can't be listed", code != 0, out)
code, out = run("shopA", "python3 -c \"import urllib.request; urllib.request.urlopen('https://example.com', timeout=5); print('REACHED')\"")
check("no internet", "REACHED" not in out, out)
code, out = run("shopA", "touch /etc/pwned && echo WROTE")
check("system is read-only", "WROTE" not in out, out)
code, out = run("shopA", "python3 -c \"x = bytearray(3 * 1024 ** 3); print('GOT')\"")
check("memory is limited", "GOT" not in out, out)
run("shopA", "python3 -c \"import os\nfor i in range(500):\n  os.fork()\"", 15000)
_, health = call("GET", "/health")
check("survives a fork bomb", health.get("ok") is True, json.dumps(health))
code, out = run("shopA", "sleep 30", 2000)
check("time limit stops long jobs", code == 124, out)
status, r = call("PUT", "/sessions/shopA/files", {"files": [{"path": "../shopB/x", "content": "aGk="}]})
check("can't write outside its folder", "error" in r, json.dumps(r))
status, r = call("GET", "/sessions/shopA/files?path=../../etc/passwd")
check("can't read outside its folder", "content" not in r, json.dumps(r)[:200])
status, r = call("POST", "/sessions/..%2Fetc")
check("refuses bad session names", "error" in r, json.dumps(r))

print(f"\n{'All attacks stopped.' if not failures else f'{len(failures)} attacks got through: ' + ', '.join(failures)}")
sys.exit(1 if failures else 0)
