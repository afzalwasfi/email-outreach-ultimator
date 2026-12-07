"""UI smoke check: starts the app headless on a temp data dir, loads routes in headless Edge, prints JS console errors.

usage: python build_tools/uicheck.py [route ...]   e.g.  #/campaigns  #/inbox
Optional env EOU_DATA_DIR to reuse a seeded data dir.
"""
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EDGE = next((p for p in [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                         r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"] if os.path.exists(p)), None)


def main():
    routes = sys.argv[1:] or ["#/campaigns"]
    data = os.environ.get("EOU_DATA_DIR") or tempfile.mkdtemp(prefix="eou-ui-")
    port = str(48000 + os.getpid() % 900)
    env = dict(os.environ, EOU_DATA_DIR=data, EOU_PORT=port, EOU_TOKEN="uicheck")
    srv = subprocess.Popen([sys.executable, "-m", "app.main", "--headless"], cwd=ROOT, env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1)
                break
            except Exception:
                time.sleep(0.2)
        bad = 0
        for r in routes:
            prof = tempfile.mkdtemp(prefix="eou-edge-")
            url = f"http://127.0.0.1:{port}/{r}"
            p = subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--disable-extensions", f"--user-data-dir={prof}", "--enable-logging=stderr",
                                "--v=0", "--virtual-time-budget=6000", "--dump-dom", url],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90)
            errs = [ln for ln in p.stderr.splitlines() if ("CONSOLE" in ln or "Uncaught" in ln) and "chrome-extension://" not in ln]
            dom = p.stdout
            m = re.search(r'<main class="main" id="view">(.*?)</main>', dom, re.S)
            text = re.sub(r"<[^>]+>", " ", m.group(1) if m else dom)
            text = re.sub(r"\s+", " ", text).strip()
            print(f"=== {r}  ({len(errs)} console messages)")
            for e in errs:
                print("   ", e[:400])
                bad += 1
            print("    view text:", text[:300])
            full = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", dom))
            for want in [w for w in os.environ.get("UICHECK_EXPECT", "").split(";") if w]:
                ok = want in full
                print(f"    expect {'OK  ' if ok else 'MISSING'} {want!r}")
                bad += 0 if ok else 1
        return 1 if bad else 0
    finally:
        srv.terminate()
        err = srv.stderr.read().decode(errors="replace") if srv.stderr else ""
        tb = [ln for ln in err.splitlines() if ln.strip()]
        if any("Traceback" in ln for ln in tb):
            print("--- server stderr ---")
            print("\n".join(tb[-40:]))


if __name__ == "__main__":
    sys.exit(main())
