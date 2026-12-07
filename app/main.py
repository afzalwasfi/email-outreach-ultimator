"""Desktop entry point for Email Outreach Ultimator."""
import ctypes
import json
import os
import secrets
import subprocess
import sys
import threading
import time
import urllib.request

from app import api, db, paths, server
from app.engine import ENGINE

LOCK_FILE = "instance.json"


def _existing_instance():
    f = paths.data_dir() / LOCK_FILE
    try:
        info = json.loads(f.read_text())
        with urllib.request.urlopen(f"http://127.0.0.1:{info['port']}/health", timeout=2) as r:
            if r.status == 200:
                return info
    except Exception:
        return None
    return None


_MUTEX = None  # held for the life of the process


def _claim_single_instance() -> bool:
    """True if we're the first instance for this data folder. A named mutex closes the race where two launches
    a second apart both start before either has written instance.json."""
    global _MUTEX
    try:
        import hashlib
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateMutexW.restype = ctypes.c_void_p
        k32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
        tag = hashlib.sha1(str(paths.data_dir()).lower().encode()).hexdigest()[:12]
        _MUTEX = k32.CreateMutexW(None, False, "Local\\" + f"{paths.APP_ID}.{tag}")
        return ctypes.get_last_error() != 183  # ERROR_ALREADY_EXISTS
    except Exception:
        return True


def _ask_existing_to_show(info) -> bool:
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{info['port']}/api/window/show", data=b"{}", method="POST",
                                     headers={"X-EOU-Token": info.get("token", ""), "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=3) as r:
            return json.loads(r.read() or b"{}").get("ok", False)
    except Exception:
        return False


def _log_to_file():
    if getattr(sys, "frozen", False):
        log = open(paths.data_dir() / "app.log", "a", buffering=1, encoding="utf-8")
        sys.stdout = log
        sys.stderr = log


def _edge_app(url):
    for exe in (os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
                os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe")):
        if os.path.exists(exe):
            return subprocess.Popen([exe, f"--app={url}", "--window-size=1400,900"])
    import webbrowser
    webbrowser.open(url)
    return None


def _start_tray(window, state):
    """System-tray icon: closing the window hides it so campaigns keep sending; Quit really exits."""
    try:
        import pystray
        from PIL import Image
    except Exception as e:
        print("tray unavailable:", e)
        return None

    def show(icon=None, item=None):
        window.show()
        window.restore()

    def quit_app(icon=None, item=None):
        state["quit"] = True
        try:
            icon.stop()
        except Exception:
            pass
        window.destroy()

    img = Image.open(paths.web_dir() / "assets" / "icon.png")
    icon = pystray.Icon(paths.APP_ID, img, f"{paths.APP_NAME} - sending engine running",
                        menu=pystray.Menu(pystray.MenuItem("Open Email Outreach Ultimator", show, default=True),
                                          pystray.MenuItem("Quit (stops sending)", quit_app)))
    icon.run_detached()
    return icon


def main():
    _log_to_file()
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(paths.APP_ID)
    except Exception:
        pass
    headless = "--headless" in sys.argv
    first = _claim_single_instance()
    existing = _existing_instance()
    if not first and not existing:
        for _ in range(60):  # the other instance is still starting up
            time.sleep(0.25)
            existing = _existing_instance()
            if existing:
                break
    if (existing or not first) and not headless:
        if existing and not _ask_existing_to_show(existing):
            _edge_app(f"http://127.0.0.1:{existing['port']}/")
        return
    db.conn()
    port = server.free_port(int(os.environ.get("EOU_PORT") or 47821))
    server.SESSION_TOKEN = os.environ.get("EOU_TOKEN") or secrets.token_urlsafe(24)
    server.start(port)
    server.TRACKING_PORT = server.free_port(int(os.environ.get("EOU_TRACKING_PORT") or 47900))
    server.start_tracking(server.TRACKING_PORT)
    (paths.data_dir() / LOCK_FILE).write_text(json.dumps({"port": port, "pid": os.getpid(), "started": time.time(),
                                                          "token": server.SESSION_TOKEN,
                                                          "tracking_port": server.TRACKING_PORT}))
    ENGINE.start()
    url = f"http://127.0.0.1:{port}/"
    print(f"{paths.APP_NAME} {paths.APP_VERSION} running at {url}")
    if headless:
        while True:
            time.sleep(3600)
    try:
        import webview
        icon_path = str(paths.web_dir() / "assets" / "icon.ico")
        window = webview.create_window(f"{paths.APP_NAME}  by {paths.APP_AUTHOR}", url, width=1440, height=920,
                                       min_size=(1100, 700), background_color="#0b0b0d", text_select=True,
                                       minimized="--minimized" in sys.argv)
        state = {"quit": False, "told": False, "tray": None}

        def on_closing():
            tray = state["tray"]
            if state["quit"] or tray is None or not db.get_setting("close_to_tray", True):
                return True
            threading.Timer(0.05, window.hide).start()
            if not state["told"]:
                state["told"] = True
                try:
                    tray.notify("Still running in the system tray so your campaigns keep sending. "
                                "Right-click the tray icon and choose Quit to exit.", paths.APP_NAME)
                except Exception:
                    pass
            return False

        def on_started():
            state["tray"] = _start_tray(window, state)

        def show_window():
            window.show()
            window.restore()
            return True

        api.WINDOW_HOOKS["show"] = show_window
        window.events.closing += on_closing
        webview.start(on_started, gui="edgechromium", icon=icon_path, private_mode=False,
                      storage_path=str(paths.data_dir() / "webview"))
        if state["tray"]:
            try:
                state["tray"].stop()
            except Exception:
                pass
    except Exception as e:
        print("pywebview failed, falling back to Edge app window:", e)
        p = _edge_app(url)
        if p:
            p.wait()
        while True:
            time.sleep(3600)
    ENGINE.stop()


if __name__ == "__main__":
    main()
